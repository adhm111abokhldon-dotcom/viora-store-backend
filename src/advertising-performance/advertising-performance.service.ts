import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { SelectQueryBuilder } from 'typeorm';

import { Ad } from '../ads/entities/ad.entity.js';
import {
  applyAdListFilters,
  type AdListFilters,
  validateAdListFilters,
} from '../ads/ad-list.query.js';
import { WindsorAdDailySpend } from '../ads/entities/windsor-ad-daily-spend.entity.js';
import { FinanceService, OrderProductInput } from '../finance/finance.service.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';
import { formatDateInTimeZone, ResolvedDateRange } from '../common/date-range.js';

interface DeliveredOrder {
  order: Order;
  date: string;
  productSalesCents: number;
  productCostCents: number;
  deliveryCostCents: number;
  deliveryChargedCents: number;
  productProfitCents: number;
  profitBeforeAdvertisingCents: number;
  products: ReturnType<FinanceService['allocateOrderProducts']>;
}

interface ProductSummary {
  productId: string;
  productName: string;
  quantity: number;
  orderIds: Set<number>;
  productSalesCents: number;
  productCostCents: number;
  allocatedDeliveryCostCents: number;
  allocatedDeliveryChargedCents: number;
  allocatedAdvertisingSpendCents: number;
}

function nextCalendarDate(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

@Injectable()
export class AdvertisingPerformanceService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly financeService: FinanceService,
  ) {}

  private applyCreatedDateRange(
    query: SelectQueryBuilder<Order>,
    range: ResolvedDateRange,
  ) {
    if (range.fromInclusive) {
      query.andWhere('order.createdAt >= :rangeStart', {
        rangeStart: range.fromInclusive,
      });
    }
    if (range.toExclusive) {
      query.andWhere('order.createdAt < :rangeEnd', {
        rangeEnd: range.toExclusive,
      });
    }
  }

  private async getAd(adId: number) {
    const ad = await this.dataSource.getRepository(Ad).findOneBy({ id: adId });
    if (!ad) {
      throw new NotFoundException(`Ad with id ${adId} not found`);
    }
    return ad;
  }

  private async getLinkedOrderStatusCounts(
    adId: number,
    range: ResolvedDateRange,
  ) {
    const query = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .innerJoin('order.ad', 'ad', 'ad.id = :adId', { adId })
      .select('order.status', 'status')
      .addSelect('COUNT(order.id)', 'count')
      .groupBy('order.status');
    this.applyCreatedDateRange(query, range);

    const rows = await query.getRawMany<{ status: OrderStatus; count: string }>();
    const counts: Record<OrderStatus, number> = {
      [OrderStatus.PENDING]: 0,
      [OrderStatus.DELIVERED]: 0,
      [OrderStatus.CANCELLED]: 0,
    };
    for (const row of rows) {
      counts[row.status] = Number(row.count);
    }
    return counts;
  }

  private async getDeliveredOrders(adId: number, range: ResolvedDateRange) {
    const query = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.items', 'item')
      .innerJoin('order.ad', 'ad', 'ad.id = :adId', { adId })
      .where('order.status = :status', { status: OrderStatus.DELIVERED })
      .orderBy('order.createdAt', 'ASC')
      .addOrderBy('order.id', 'ASC')
      .addOrderBy('item.id', 'ASC');
    this.applyCreatedDateRange(query, range);

    const orders = await query.getMany();
    return orders.map((order): DeliveredOrder => {
      const items: OrderProductInput[] = (order.items ?? []).map((item) => ({
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        unitSalePrice: item.unitSalePrice,
        unitCost: item.unitCost,
      }));
      const financials = this.financeService.calculateOrderFinancials(
        items,
        order.deliveryCharged,
        order.deliveryCost,
      );
      const deliveryCostCents = this.financeService.toCents(order.deliveryCost);
      const deliveryChargedCents = this.financeService.toCents(
        order.deliveryCharged,
      );

      return {
        order,
        date: formatDateInTimeZone(order.createdAt),
        productSalesCents: financials.productSalesCents,
        productCostCents: financials.productCostCents,
        deliveryCostCents,
        deliveryChargedCents,
        productProfitCents: financials.productProfitCents,
        profitBeforeAdvertisingCents:
          financials.profitBeforeAdvertisingCents,
        products: this.financeService.allocateOrderProducts(
          items,
          deliveryCostCents,
          deliveryChargedCents,
        ),
      };
    });
  }

  private async getLinkedOrdersPage(
    adId: number,
    range: ResolvedDateRange,
    page: number,
    limit: number,
  ) {
    const query = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.items', 'item')
      .innerJoin('order.ad', 'ad', 'ad.id = :adId', { adId })
      .orderBy('order.createdAt', 'DESC')
      .addOrderBy('order.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    this.applyCreatedDateRange(query, range);
    return query.getManyAndCount();
  }

  private async getWindsorSpend(adId: number, range: ResolvedDateRange) {
    const query = this.dataSource
      .getRepository(WindsorAdDailySpend)
      .createQueryBuilder('spend')
      .where('spend.adId = :adId', { adId })
      .orderBy('spend.date', 'ASC');
    if (range.fromDate) {
      query.andWhere('spend.date >= :fromDate', {
        fromDate: range.fromDate,
      });
    }
    if (range.toDate) {
      query.andWhere('spend.date <= :toDate', {
        toDate: range.toDate,
      });
    }
    return query.getMany();
  }

  private buildProductSummary(
    orders: DeliveredOrder[],
    allocationByProduct: Map<string, number>,
  ) {
    const products = new Map<string, ProductSummary>();
    for (const order of orders) {
      for (const product of order.products) {
        const summary = products.get(product.productId) ?? {
          productId: product.productId,
          productName: product.productName,
          quantity: 0,
          orderIds: new Set<number>(),
          productSalesCents: 0,
          productCostCents: 0,
          allocatedDeliveryCostCents: 0,
          allocatedDeliveryChargedCents: 0,
          allocatedAdvertisingSpendCents: 0,
        };
        summary.quantity += product.quantity;
        summary.orderIds.add(order.order.id);
        summary.productSalesCents += product.productSalesCents;
        summary.productCostCents += product.productCostCents;
        summary.allocatedDeliveryCostCents +=
          product.allocatedDeliveryCostCents;
        summary.allocatedDeliveryChargedCents +=
          product.allocatedDeliveryChargedCents;
        products.set(product.productId, summary);
      }
    }

    for (const [productId, cents] of allocationByProduct) {
      const summary = products.get(productId);
      if (summary) {
        summary.allocatedAdvertisingSpendCents += cents;
      }
    }

    return Array.from(products.values()).map((product) => {
      const productProfitCents =
        product.productSalesCents -
        product.productCostCents -
        product.allocatedDeliveryCostCents;
      const profitBeforeAdvertisingCents =
        productProfitCents + product.allocatedDeliveryChargedCents;

      return {
        productId: Number(product.productId),
        productName: product.productName,
        quantity: product.quantity,
        orderCount: product.orderIds.size,
        productRevenue: this.financeService.fromCents(
          product.productSalesCents,
        ),
        productCost: this.financeService.fromCents(
          product.productCostCents,
        ),
        allocatedDeliveryCost: this.financeService.fromCents(
          product.allocatedDeliveryCostCents,
        ),
        allocatedDeliveryCharged: this.financeService.fromCents(
          product.allocatedDeliveryChargedCents,
        ),
        profitBeforeAdvertising: this.financeService.fromCents(
          profitBeforeAdvertisingCents,
        ),
        allocatedAdvertisingSpend: this.financeService.fromCents(
          product.allocatedAdvertisingSpendCents,
        ),
        netProfitAfterAdvertising: this.financeService.fromCents(
          profitBeforeAdvertisingCents -
            product.allocatedAdvertisingSpendCents,
        ),
      };
    });
  }

  async getDailyPerformance(
    adId: number,
    range: ResolvedDateRange,
    page = 1,
    limit = 50,
  ) {
    if (!Number.isSafeInteger(page) || page < 1) {
      throw new BadRequestException('Page must be a positive integer');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('Limit must be between 1 and 100');
    }

    const [, statusCounts, orders, windsorSpend, orderPage] = await Promise.all([
      this.getAd(adId),
      this.getLinkedOrderStatusCounts(adId, range),
      this.getDeliveredOrders(adId, range),
      this.getWindsorSpend(adId, range),
      this.getLinkedOrdersPage(adId, range, page, limit),
    ]);

    const windsorSpendByDate = new Map<string, number>();
    let totalSpendCents = 0;
    for (const spend of windsorSpend) {
      const amountCents = this.financeService.toCents(spend.amount);
      windsorSpendByDate.set(
        spend.date,
        (windsorSpendByDate.get(spend.date) ?? 0) + amountCents,
      );
      totalSpendCents += amountCents;
    }

    const allocation = this.financeService.allocateAdvertisingSpend(
      totalSpendCents,
      orders.map((order) => ({
        orderId: order.order.id,
        productIds: order.products.map((product) => product.productId),
      })),
    );
    const ordersByDate = new Map<string, DeliveredOrder[]>();
    for (const order of orders) {
      const dayOrders = ordersByDate.get(order.date) ?? [];
      dayOrders.push(order);
      ordersByDate.set(order.date, dayOrders);
    }
    const profitBeforeAdvertisingCents = orders.reduce(
      (total, order) => total + order.profitBeforeAdvertisingCents,
      0,
    );
    const productSummary = this.buildProductSummary(
      orders,
      allocation.allocationByProduct,
    );
    const dates = new Set([
      ...orders.map((order) => order.date),
      ...windsorSpendByDate.keys(),
    ]);
    if (range.fromDate && range.toDate) {
      let date = range.fromDate;
      while (date <= range.toDate) {
        dates.add(date);
        date = nextCalendarDate(date);
      }
    }
    const dailyData = Array.from(dates)
      .sort()
      .map((date) => {
        const dayOrders = ordersByDate.get(date) ?? [];
        const dayProfit = dayOrders.reduce(
          (total, order) => total + order.profitBeforeAdvertisingCents,
          0,
        );
        const windsorSpendCents = windsorSpendByDate.get(date) ?? 0;

        return {
          date,
          dateBasis: 'createdAt',
          productRevenue: this.financeService.fromCents(
            dayOrders.reduce(
              (total, order) => total + order.productSalesCents,
              0,
            ),
          ),
          productCost: this.financeService.fromCents(
            dayOrders.reduce(
              (total, order) => total + order.productCostCents,
              0,
            ),
          ),
          deliveryCost: this.financeService.fromCents(
            dayOrders.reduce(
              (total, order) => total + order.deliveryCostCents,
              0,
            ),
          ),
          deliveryCharged: this.financeService.fromCents(
            dayOrders.reduce(
              (total, order) => total + order.deliveryChargedCents,
              0,
            ),
          ),
          profitBeforeAdvertising: this.financeService.fromCents(dayProfit),
          windsorAdvertisingSpend: this.financeService.fromCents(
            windsorSpendCents,
          ),
          advertisingSpend: this.financeService.fromCents(
            windsorSpendCents,
          ),
          netProfitAfterAdvertising: this.financeService.fromCents(
            dayProfit - windsorSpendCents,
          ),
          deliveredOrders: dayOrders.length,
        };
      });

    const [pageOrders, totalLinkedOrders] = orderPage;
    const linkedOrders = pageOrders.map((order) => {
      const items: OrderProductInput[] = (order.items ?? []).map((item) => ({
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        unitSalePrice: item.unitSalePrice,
        unitCost: item.unitCost,
      }));
      const financials = this.financeService.calculateOrderFinancials(
        items,
        order.deliveryCharged,
        order.deliveryCost,
      );
      const itemProducts = this.financeService.allocateOrderProducts(
        items,
        financials.deliveryCostCents,
        financials.deliveryChargedCents,
      );
      const isDelivered = order.status === OrderStatus.DELIVERED;
      const assignedAdvertisingSpend =
        allocation.allocationByOrder.get(order.id);

      return {
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        creationDate: order.createdAt,
        deliveryDate: order.deliveredAt,
        confirmationDate: order.confirmedAt,
        status: order.status,
        products: itemProducts.map((product) => ({
          productId: Number(product.productId),
          productName: product.productName,
          quantity: product.quantity,
          productRevenue: this.financeService.fromCents(
            product.productSalesCents,
          ),
          productCost: this.financeService.fromCents(
            product.productCostCents,
          ),
          allocatedDeliveryCost: this.financeService.fromCents(
            product.allocatedDeliveryCostCents,
          ),
          allocatedDeliveryCharged: this.financeService.fromCents(
            product.allocatedDeliveryChargedCents,
          ),
          profitBeforeAdvertising: this.financeService.fromCents(
            product.profitBeforeAdvertisingCents,
          ),
        })),
        productRevenue: this.financeService.fromCents(
          financials.productSalesCents,
        ),
        productCost: this.financeService.fromCents(
          financials.productCostCents,
        ),
        deliveryCost: this.financeService.fromCents(
          financials.deliveryCostCents,
        ),
        deliveryCharged: this.financeService.fromCents(
          financials.deliveryChargedCents,
        ),
        profitBeforeAdvertising: isDelivered
          ? this.financeService.fromCents(
              financials.profitBeforeAdvertisingCents,
            )
          : null,
        allocatedAdvertisingSpend:
          isDelivered && assignedAdvertisingSpend !== undefined
            ? this.financeService.fromCents(assignedAdvertisingSpend)
            : null,
        netProfitAfterAdvertising:
          isDelivered && assignedAdvertisingSpend !== undefined
            ? this.financeService.fromCents(
                financials.profitBeforeAdvertisingCents -
                  assignedAdvertisingSpend,
              )
            : null,
      };
    });
    const allocatedAdvertisingSpendCents = Array.from(
      allocation.allocationByOrder.values(),
    ).reduce((total, cents) => total + cents, 0);

    return {
      adId,
      period: { from: range.fromDate, to: range.toDate },
      dateBasis: {
        orders: 'createdAt',
        advertisingSpend: 'Windsor daily spend date',
      },
      summary: {
        advertisingSpend: this.financeService.fromCents(totalSpendCents),
        syncedAdvertisingSpend: this.financeService.fromCents(
          totalSpendCents,
        ),
        advertisingSpendCoverage:
          'Windsor daily records since sync start; lifetime totals excluded',
        clicks: null,
        messages: null,
        costPerMessage: null,
        linkedOrders: totalLinkedOrders,
        deliveredOrders: orders.length,
        cancelledOrders: statusCounts[OrderStatus.CANCELLED],
        pendingOrders: statusCounts[OrderStatus.PENDING],
        costPerDeliveredOrder:
          orders.length > 0
            ? this.financeService.fromCents(
                Math.round(
                  totalSpendCents / orders.length,
                ),
              )
            : null,
        productRevenue: this.financeService.fromCents(
          orders.reduce(
            (total, order) => total + order.productSalesCents,
            0,
          ),
        ),
        productCost: this.financeService.fromCents(
          orders.reduce(
            (total, order) => total + order.productCostCents,
            0,
          ),
        ),
        actualDeliveryCost: this.financeService.fromCents(
          orders.reduce(
            (total, order) => total + order.deliveryCostCents,
            0,
          ),
        ),
        deliveryCharged: this.financeService.fromCents(
          orders.reduce(
            (total, order) => total + order.deliveryChargedCents,
            0,
          ),
        ),
        profitBeforeAdvertising: this.financeService.fromCents(
          profitBeforeAdvertisingCents,
        ),
        allocatedAdvertisingSpend: this.financeService.fromCents(
          allocatedAdvertisingSpendCents,
        ),
        unallocatedAdvertisingSpend: this.financeService.fromCents(
          allocation.unallocatedCents,
        ),
        netProfitAfterAdvertising: this.financeService.fromCents(
          profitBeforeAdvertisingCents - totalSpendCents,
        ),
      },
      dailyData,
      products: productSummary,
      linkedOrders,
      pagination: {
        currentPage: page,
        limit,
        totalLinkedOrders,
        totalPages: Math.ceil(totalLinkedOrders / limit),
        hasNextPage: page * limit < totalLinkedOrders,
        hasPreviousPage: page > 1,
      },
    };
  }

  async getAllAdsPerformance(
    range: ResolvedDateRange,
    page = 1,
    limit = 50,
    adsPage = 1,
    adsLimit = 20,
    filters: AdListFilters = {},
  ) {
    if (!Number.isSafeInteger(adsPage) || adsPage < 1) {
      throw new BadRequestException('Ads page must be a positive integer');
    }
    if (
      !Number.isSafeInteger(adsLimit) ||
      adsLimit < 1 ||
      adsLimit > 100
    ) {
      throw new BadRequestException('Ads limit must be between 1 and 100');
    }
    validateAdListFilters(filters);

    const repository = this.dataSource.getRepository(Ad);
    const buildQuery = () => {
      const query = repository.createQueryBuilder('ad');
      applyAdListFilters(query, filters);
      return query.orderBy('ad.createdAt', 'DESC').addOrderBy('ad.id', 'DESC');
    };
    const [allAds, pageResult] = await Promise.all([
      buildQuery().getMany(),
      buildQuery()
        .skip((adsPage - 1) * adsLimit)
        .take(adsLimit)
        .getManyAndCount(),
    ]);

    const performances = await Promise.all(
      allAds.map((ad) => this.getDailyPerformance(ad.id, range, page, limit)),
    );
    const [pageAds, total] = pageResult;
    const pageAdIds = new Set(pageAds.map((ad) => ad.id));
    const totals = {
      linkedOrders: 0,
      deliveredOrders: 0,
      cancelledOrders: 0,
      pendingOrders: 0,
      productRevenueCents: 0,
      productCostCents: 0,
      actualDeliveryCostCents: 0,
      deliveryChargedCents: 0,
      profitBeforeAdvertisingCents: 0,
      advertisingSpendCents: 0,
      allocatedAdvertisingSpendCents: 0,
      unallocatedAdvertisingSpendCents: 0,
      netProfitAfterAdvertisingCents: 0,
    };

    for (const performance of performances) {
      const summary = performance.summary;
      totals.linkedOrders += summary.linkedOrders;
      totals.deliveredOrders += summary.deliveredOrders;
      totals.cancelledOrders += summary.cancelledOrders;
      totals.pendingOrders += summary.pendingOrders;
      totals.productRevenueCents += this.financeService.toCents(summary.productRevenue);
      totals.productCostCents += this.financeService.toCents(summary.productCost);
      totals.actualDeliveryCostCents += this.financeService.toCents(
        summary.actualDeliveryCost,
      );
      totals.deliveryChargedCents += this.financeService.toCents(
        summary.deliveryCharged,
      );
      totals.profitBeforeAdvertisingCents += this.financeService.toCents(
        summary.profitBeforeAdvertising,
      );
      totals.advertisingSpendCents += this.financeService.toCents(
        summary.advertisingSpend,
      );
      totals.allocatedAdvertisingSpendCents += this.financeService.toCents(
        summary.allocatedAdvertisingSpend,
      );
      totals.unallocatedAdvertisingSpendCents += this.financeService.toCents(
        summary.unallocatedAdvertisingSpend,
      );
      totals.netProfitAfterAdvertisingCents += this.financeService.toCents(
        summary.netProfitAfterAdvertising,
      );
    }

    return {
      data: performances.filter((performance) =>
        pageAdIds.has(performance.adId),
      ),
      meta: {
        total,
        page: adsPage,
        limit: adsLimit,
        totalPages: Math.ceil(total / adsLimit),
      },
      summary: {
        adCount: total,
        linkedOrders: totals.linkedOrders,
        deliveredOrders: totals.deliveredOrders,
        cancelledOrders: totals.cancelledOrders,
        pendingOrders: totals.pendingOrders,
        productRevenue: this.financeService.fromCents(
          totals.productRevenueCents,
        ),
        productCost: this.financeService.fromCents(totals.productCostCents),
        actualDeliveryCost: this.financeService.fromCents(
          totals.actualDeliveryCostCents,
        ),
        deliveryCharged: this.financeService.fromCents(
          totals.deliveryChargedCents,
        ),
        profitBeforeAdvertising: this.financeService.fromCents(
          totals.profitBeforeAdvertisingCents,
        ),
        advertisingSpend: this.financeService.fromCents(
          totals.advertisingSpendCents,
        ),
        allocatedAdvertisingSpend: this.financeService.fromCents(
          totals.allocatedAdvertisingSpendCents,
        ),
        unallocatedAdvertisingSpend: this.financeService.fromCents(
          totals.unallocatedAdvertisingSpendCents,
        ),
        netProfitAfterAdvertising: this.financeService.fromCents(
          totals.netProfitAfterAdvertisingCents,
        ),
      },
    };
  }
}
