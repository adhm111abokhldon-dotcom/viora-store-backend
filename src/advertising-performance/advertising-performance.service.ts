import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { SelectQueryBuilder } from 'typeorm';

import { Ad } from '../ads/entities/ad.entity.js';
import {
  applyAdListFilters,
  type AdListFilters,
  validateAdListFilters,
} from '../ads/ad-list.query.js';
import { WindsorAdDailySpend } from '../ads/entities/windsor-ad-daily-spend.entity.js';
import {
  FinanceService,
  OrderProductInput,
} from '../finance/finance.service.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';
import {
  formatDateInTimeZone,
  ResolvedDateRange,
} from '../common/date-range.js';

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

  private applyDateRange(
    query: SelectQueryBuilder<Order>,
    range: ResolvedDateRange,
  ) {
    if (range.fromInclusive) {
      query.andWhere(`order.createdAt >= :rangeStart`, {
        rangeStart: range.fromInclusive,
      });
    }
    if (range.toExclusive) {
      query.andWhere(`order.createdAt < :rangeEnd`, {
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
    this.applyDateRange(query, range);

    const rows = await query.getRawMany<{
      status: OrderStatus;
      count: string;
    }>();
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
    this.applyDateRange(query, range);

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
        profitBeforeAdvertisingCents: financials.profitBeforeAdvertisingCents,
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
      .where('order.status <> :cancelled', { cancelled: OrderStatus.CANCELLED })
      .orderBy('order.createdAt', 'DESC')
      .addOrderBy('order.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    this.applyDateRange(query, range);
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
        productCost: this.financeService.fromCents(product.productCostCents),
        allocatedDeliveryCost: this.financeService.fromCents(
          product.allocatedDeliveryCostCents,
        ),
        allocatedDeliveryCharged: this.financeService.fromCents(
          product.allocatedDeliveryChargedCents,
        ),
        productProfit: this.financeService.fromCents(productProfitCents),
        customerTotal: this.financeService.fromCents(
          product.productSalesCents + product.allocatedDeliveryChargedCents,
        ),
        profitBeforeAdvertising: this.financeService.fromCents(
          profitBeforeAdvertisingCents,
        ),
        allocatedAdvertisingSpend: this.financeService.fromCents(
          product.allocatedAdvertisingSpendCents,
        ),
        netProfitAfterAdvertising: this.financeService.fromCents(
          profitBeforeAdvertisingCents - product.allocatedAdvertisingSpendCents,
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

    const [ad, statusCounts, orders, windsorSpend, orderPage] =
      await Promise.all([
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
          productProfit: this.financeService.fromCents(
            dayOrders.reduce((sum, o) => sum + o.productProfitCents, 0),
          ),
          customerTotal: this.financeService.fromCents(
            dayOrders.reduce(
              (sum, o) => sum + o.productSalesCents + o.deliveryChargedCents,
              0,
            ),
          ),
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
          windsorAdvertisingSpend:
            this.financeService.fromCents(windsorSpendCents),
          advertisingSpend: this.financeService.fromCents(windsorSpendCents),
          netProfitAfterAdvertising: this.financeService.fromCents(
            dayProfit - windsorSpendCents,
          ),
          deliveredOrders: dayOrders.length,
        };
      });

    const [pageOrders, totalLinkedOrders] = orderPage;
    const realizedIds = new Set(orders.map((o) => o.order.id));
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
      const isDelivered = realizedIds.has(order.id);
      const assignedAdvertisingSpend = allocation.allocationByOrder.get(
        order.id,
      );

      return {
        id: order.id,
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
          productCost: this.financeService.fromCents(product.productCostCents),
          allocatedDeliveryCost: this.financeService.fromCents(
            product.allocatedDeliveryCostCents,
          ),
          allocatedDeliveryCharged: this.financeService.fromCents(
            product.allocatedDeliveryChargedCents,
          ),
          productProfit: isDelivered
            ? this.financeService.fromCents(product.productProfitCents)
            : null,
          profitBeforeAdvertising: isDelivered
            ? this.financeService.fromCents(
                product.profitBeforeAdvertisingCents,
              )
            : null,
        })),
        productRevenue: this.financeService.fromCents(
          financials.productSalesCents,
        ),
        productCost: this.financeService.fromCents(financials.productCostCents),
        deliveryCost: this.financeService.fromCents(
          financials.deliveryCostCents,
        ),
        deliveryCharged: this.financeService.fromCents(
          financials.deliveryChargedCents,
        ),
        customerTotal: this.financeService.fromCents(
          financials.totalRevenueCents,
        ),
        productProfit: isDelivered
          ? this.financeService.fromCents(financials.productProfitCents)
          : null,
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
      lastSyncedAt: ad.lastSyncedAt,
      todayMayBePartial: true,
      dateBasis: {
        orders: 'createdAt',
        financials: 'createdAt',
        advertisingSpend: 'Windsor daily spend date',
      },
      summary: {
        advertisingSpend: this.financeService.fromCents(totalSpendCents),
        syncedAdvertisingSpend: this.financeService.fromCents(totalSpendCents),
        advertisingSpendCoverage:
          'Windsor daily records since sync start; lifetime totals excluded',
        clicks: null,
        messages: null,
        costPerMessage: null,
        linkedOrders: totalLinkedOrders,
        cohortDeliveredOrders: statusCounts[OrderStatus.DELIVERED],
        productProfit: this.financeService.fromCents(
          orders.reduce((sum, o) => sum + o.productProfitCents, 0),
        ),
        customerTotal: this.financeService.fromCents(
          orders.reduce(
            (sum, o) => sum + o.productSalesCents + o.deliveryChargedCents,
            0,
          ),
        ),
        deliveredOrders: orders.length,
        cancelledOrders: statusCounts[OrderStatus.CANCELLED],
        pendingOrders: statusCounts[OrderStatus.PENDING],
        costPerDeliveredOrder:
          orders.length > 0
            ? this.financeService.fromCents(
                Math.round(totalSpendCents / orders.length),
              )
            : null,
        productRevenue: this.financeService.fromCents(
          orders.reduce((total, order) => total + order.productSalesCents, 0),
        ),
        productCost: this.financeService.fromCents(
          orders.reduce((total, order) => total + order.productCostCents, 0),
        ),
        actualDeliveryCost: this.financeService.fromCents(
          orders.reduce((total, order) => total + order.deliveryCostCents, 0),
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
    if (!Number.isSafeInteger(adsLimit) || adsLimit < 1 || adsLimit > 100) {
      throw new BadRequestException('Ads limit must be between 1 and 100');
    }
    validateAdListFilters(filters);

    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    ) {
      throw new BadRequestException('Invalid linked orders pagination');
    }

    const matching = this.dataSource.getRepository(Ad).createQueryBuilder('ad');
    applyAdListFilters(matching, filters);
    const [pageResult, { summary, campaigns }] = await Promise.all([
      matching
        .clone()
        .orderBy('ad.createdAt', 'DESC')
        .addOrderBy('ad.id', 'DESC')
        .skip((adsPage - 1) * adsLimit)
        .take(adsLimit)
        .getManyAndCount(),
      this.filteredSummary(matching, range),
    ]);
    const [ads, total] = pageResult;
    const data = await Promise.all(
      ads.map((ad) => this.getDailyPerformance(ad.id, range, page, limit)),
    );
    return {
      data,
      meta: {
        total,
        page: adsPage,
        limit: adsLimit,
        totalPages: Math.ceil(total / adsLimit),
      },
      dateBasis: {
        orders: 'createdAt',
        financials: 'createdAt',
        advertisingSpend: 'Windsor daily spend date',
      },
      campaigns,
      summary: { adCount: total, ...summary },
    };
  }

  private async filteredSummary(
    matching: SelectQueryBuilder<Ad>,
    range: ResolvedDateRange,
  ) {
    // Reuse exactly the page filters. Aggregate each source before joining so
    // multiple items and multiple spend days cannot multiply each other.
    const [sql, params] = matching
      .select('ad.id', 'id')
      .addSelect('ad.campaignId', 'campaignId')
      .addSelect('ad.campaignName', 'campaignName')
      .getQueryAndParameters();
    const bind = (value: Date | string) => '$' + params.push(value);
    const from = range.fromInclusive ? bind(range.fromInclusive) : null;
    const until = range.toExclusive ? bind(range.toExclusive) : null;
    const during = (field: string) =>
      [
        from ? `AND ${field} >= ${from}` : '',
        until ? `AND ${field} < ${until}` : '',
      ].join(' ');
    const [row, ...groups] = await this.dataSource.query<Record<string, string>[]>(
      `
      WITH matched AS (${sql}),
      cohort AS (
        SELECT o."adId", COUNT(*) FILTER (WHERE status <> 'cancelled') AS linked,
          COUNT(*) FILTER (WHERE status = 'pending') AS pending,
          COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled,
          COUNT(*) FILTER (WHERE status = 'delivered') AS delivered
        FROM orders o JOIN matched m ON m.id=o."adId"
        WHERE o."deletedAt" IS NULL ${during('o."createdAt"')}
        GROUP BY o."adId"
      ), delivered AS (
        SELECT o.id,o."adId",o."deliveryCost",o."deliveryCharged",
          SUM(i.quantity*i."unitSalePrice") AS revenue, SUM(i.quantity*i."unitCost") AS cost,
          COUNT(i."productId") AS lines
        FROM orders o JOIN matched m ON m.id=o."adId"
        LEFT JOIN order_items i ON i."orderId"=o.id
        WHERE o."deletedAt" IS NULL AND o.status='delivered' ${during('o."createdAt"')}
        GROUP BY o.id
      ), sales AS (
        SELECT "adId",COUNT(*) AS realized,SUM(revenue) AS revenue,SUM(cost) AS cost,
          SUM("deliveryCost") AS delivery,SUM("deliveryCharged") AS charged,SUM(lines) AS lines
        FROM delivered GROUP BY "adId"
      ), spend AS (
        SELECT w."adId",SUM(w.amount) AS amount
        FROM windsor_ad_daily_spend w JOIN matched m ON m.id=w."adId"
        WHERE true
          ${range.fromDate ? 'AND w.date >= ' + bind(range.fromDate) : ''}
          ${range.toDate ? 'AND w.date <= ' + bind(range.toDate) : ''}
        GROUP BY w."adId"
      )
      SELECT GROUPING(m."campaignId") AS overall, m."campaignId",
        MAX(m."campaignName") AS "campaignName", COUNT(*) AS ads,
        SUM(linked) AS linked, SUM(pending) AS pending, SUM(cancelled) AS cancelled,
        SUM(c.delivered) AS cohort, SUM(realized) AS realized, SUM(revenue) AS revenue,
        SUM(cost) AS cost,SUM(delivery) AS delivery,SUM(charged) AS charged,
        SUM(amount) AS spend, SUM(amount) FILTER (WHERE s.lines>0) AS allocated
      FROM matched m LEFT JOIN cohort c ON c."adId"=m.id
        LEFT JOIN sales s ON s."adId"=m.id LEFT JOIN spend w ON w."adId"=m.id
      GROUP BY GROUPING SETS ((), (m."campaignId", CASE WHEN m."campaignId" IS NULL THEN m."campaignName" END))
      ORDER BY overall DESC, spend DESC NULLS LAST, m."campaignId", "campaignName"
    `,
      params,
    );
    return {
      summary: this.formatSummary(row),
      campaigns: groups.map(group => ({
        campaignId: group.campaignId,
        campaignName: group.campaignName,
        adCount: Number(group.ads),
        ...this.formatSummary(group),
      })),
    };
  }

  private formatSummary(row: Record<string, string>) {
    const cents = (key: string) => this.financeService.toCents(row[key] ?? 0);
    const money = (value: number) => this.financeService.fromCents(value);
    const productProfit = cents('revenue') - cents('cost') - cents('delivery');
    const profit = productProfit + cents('charged');
    return {
      linkedOrders: Number(row.linked ?? 0),
      deliveredOrders: Number(row.realized ?? 0),
      costPerDeliveredOrder: Number(row.realized) > 0
        ? money(Math.round(cents('spend') / Number(row.realized)))
        : null,
      cohortDeliveredOrders: Number(row.cohort ?? 0),
      cancelledOrders: Number(row.cancelled ?? 0),
      pendingOrders: Number(row.pending ?? 0),
      productRevenue: money(cents('revenue')),
      productCost: money(cents('cost')),
      actualDeliveryCost: money(cents('delivery')),
      deliveryCharged: money(cents('charged')),
      customerTotal: money(cents('revenue') + cents('charged')),
      productProfit: money(productProfit),
      profitBeforeAdvertising: money(profit),
      advertisingSpend: money(cents('spend')),
      allocatedAdvertisingSpend: money(cents('allocated')),
      unallocatedAdvertisingSpend: money(cents('spend') - cents('allocated')),
      netProfitAfterAdvertising: money(profit - cents('spend')),
    };
  }
}
