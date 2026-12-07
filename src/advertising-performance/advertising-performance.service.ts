import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { SelectQueryBuilder } from 'typeorm';

import { Ad } from '../ads/entities/ad.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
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

  private async getExpenses(adId: number, range: ResolvedDateRange) {
    const query = this.dataSource
      .getRepository(AdvertisingExpense)
      .createQueryBuilder('expense')
      .where('expense.adId = :adId', { adId })
      .orderBy('expense.date', 'ASC');
    if (range.fromDate) {
      query.andWhere('expense.date >= :fromDate', {
        fromDate: range.fromDate,
      });
    }
    if (range.toDate) {
      query.andWhere('expense.date <= :toDate', { toDate: range.toDate });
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

    const [ad, statusCounts, orders, expenses, orderPage] = await Promise.all([
      this.getAd(adId),
      this.getLinkedOrderStatusCounts(adId, range),
      this.getDeliveredOrders(adId, range),
      this.getExpenses(adId, range),
      this.getLinkedOrdersPage(adId, range, page, limit),
    ]);

    const expenseByDate = new Map<string, number>();
    let datedSpendCents = 0;
    for (const expense of expenses) {
      const amountCents = this.financeService.toCents(expense.amount);
      expenseByDate.set(
        expense.date,
        (expenseByDate.get(expense.date) ?? 0) + amountCents,
      );
      datedSpendCents += amountCents;
    }

    const syncedSpendCents =
      range.preset === 'max'
        ? this.financeService.toCents(ad.totalSpend)
        : 0;
    const totalSpendCents = datedSpendCents + syncedSpendCents;
    const allocation = this.financeService.allocateAdvertisingSpend(
      totalSpendCents,
      orders.map((order) => ({
        orderId: order.order.id,
        productIds: order.products.map((product) => product.productId),
      })),
    );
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
      ...expenseByDate.keys(),
    ]);
    if (range.fromDate && range.toDate) {
      let date = range.fromDate;
      while (date <= range.toDate) {
        dates.add(date);
        date = nextCalendarDate(date);
      }
    }
    const orderByDate = new Map<string, DeliveredOrder[]>();
    for (const order of orders) {
      const dayOrders = orderByDate.get(order.date) ?? [];
      dayOrders.push(order);
      orderByDate.set(order.date, dayOrders);
    }
    const dailyData = Array.from(dates)
      .sort()
      .map((date) => {
        const dayOrders = orderByDate.get(date) ?? [];
        const dayProfit = dayOrders.reduce(
          (total, order) => total + order.profitBeforeAdvertisingCents,
          0,
        );
        const expenseSpendCents = expenseByDate.get(date) ?? 0;

        return {
          date,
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
          datedAdvertisingSpend: this.financeService.fromCents(
            expenseSpendCents,
          ),
          netProfitAfterAdvertising:
            syncedSpendCents > 0
              ? null
              : this.financeService.fromCents(dayProfit - expenseSpendCents),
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
        deliveryDate: order.deliveredAt ?? order.confirmedAt,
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
      summary: {
        advertisingSpend: this.financeService.fromCents(totalSpendCents),
        datedAdvertisingSpend: this.financeService.fromCents(
          datedSpendCents,
        ),
        syncedAdvertisingSpend: this.financeService.fromCents(
          syncedSpendCents,
        ),
        advertisingSpendCoverage:
          range.preset === 'max'
            ? 'synced ad totals plus dated expenses; synced spend has no daily breakdown'
            : 'dated expenses only; synced ad totals cannot be filtered by date',
        clicks: null,
        messages: null,
        costPerMessage: null,
        linkedOrders: totalLinkedOrders,
        deliveredOrders: statusCounts[OrderStatus.DELIVERED],
        cancelledOrders: statusCounts[OrderStatus.CANCELLED],
        pendingOrders: statusCounts[OrderStatus.PENDING],
        costPerDeliveredOrder:
          statusCounts[OrderStatus.DELIVERED] > 0
            ? this.financeService.fromCents(
                Math.round(
                  totalSpendCents /
                    statusCounts[OrderStatus.DELIVERED],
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
          totalSpendCents - allocatedAdvertisingSpendCents,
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
  ) {
    const ads = await this.dataSource.getRepository(Ad).find({
      order: { createdAt: 'DESC' },
    });
    return Promise.all(
      ads.map((ad) =>
        this.getDailyPerformance(ad.id, range, page, limit),
      ),
    );
  }
}
