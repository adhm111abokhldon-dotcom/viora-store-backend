import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { SelectQueryBuilder } from 'typeorm';

import { WindsorAdDailySpend } from '../ads/entities/windsor-ad-daily-spend.entity.js';
import {
  AllocatedOrderProduct,
  FinanceService,
  OrderProductInput,
} from '../finance/finance.service.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';
import {
  formatDateInTimeZone,
  ResolvedDateRange,
} from '../common/date-range.js';

interface ReportOrderRow {
  orderId: number | string;
  deliveredAt: Date | string;
  isPaymentReceived: boolean;
  totalAmount: string;
  status: OrderStatus;
  deliveryCost: string;
  deliveryCharged: string;
  adId: number | string | null;
  itemId: number | string | null;
  productId: number | string | null;
  productName: string | null;
  quantity: number | string | null;
  unitSalePrice: string | null;
  unitCost: string | null;
}

interface ReportOrder {
  id: number;
  isPaymentReceived: boolean;
  totalAmountCents: number;
  date: string;
  status: OrderStatus;
  adId: number | null;
  deliveryCost: string;
  deliveryCharged: string;
  items: OrderProductInput[];
  products: AllocatedOrderProduct[];
  productSalesCents: number;
  productCostCents: number;
  deliveryCostCents: number;
  deliveryChargedCents: number;
  productProfitCents: number;
  profitBeforeAdvertisingCents: number;
}

interface ProductTotals {
  productId: string;
  productName: string;
  unitsSold: number;
  orderIds: Set<number>;
  productRevenueCents: number;
  productCostCents: number;
  allocatedDeliveryCostCents: number;
  allocatedDeliveryChargedCents: number;
  allocatedAdvertisingSpendCents: number;
}

interface AdvertisingAllocations {
  byOrder: Map<number, number>;
  byProduct: Map<string, number>;
  allocatedSpendCents: number;
  unallocatedSpendCents: number;
  windsorSpendCents: number;
}

function nextCalendarDate(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly financeService: FinanceService,
  ) {}

  private applyRange(
    query: SelectQueryBuilder<Order>,
    range: ResolvedDateRange,
    dateField: string,
  ): SelectQueryBuilder<Order> {
    if (range.fromInclusive) {
      query.andWhere(`${dateField} >= :rangeStart`, {
        rangeStart: range.fromInclusive,
      });
    }
    if (range.toExclusive) {
      query.andWhere(`${dateField} < :rangeEnd`, {
        rangeEnd: range.toExclusive,
      });
    }
    return query;
  }

  private async getOrderStatuses(range: ResolvedDateRange) {
    const query = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .select('order.status', 'status')
      .addSelect('COUNT(order.id)', 'count');

    this.applyRange(query, range, 'order.createdAt');

    const rows = await query
      .groupBy('order.status')
      .getRawMany<{ status: OrderStatus; count: string }>();
    const counts: Record<OrderStatus, number> = {
      [OrderStatus.PENDING]: 0,
      [OrderStatus.DELIVERED]: 0,
      [OrderStatus.CANCELLED]: 0,
    };

    for (const row of rows) {
      counts[row.status] = Number(row.count);
    }

    return {
      pending: counts[OrderStatus.PENDING],
      delivered: counts[OrderStatus.DELIVERED],
      cancelled: counts[OrderStatus.CANCELLED],
      total: Object.values(counts).reduce((sum, count) => sum + count, 0),
    };
  }

  private async getDeliveredOrders(
    range: ResolvedDateRange,
    adId?: number,
  ): Promise<ReportOrder[]> {
    const query = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .leftJoin('order.items', 'item')
      .leftJoin('order.ad', 'ad')
      .select('order.id', 'orderId')
      .addSelect('order.deliveredAt', 'deliveredAt')
      .addSelect('order.isPaymentReceived', 'isPaymentReceived')
      .addSelect('order.totalAmount', 'totalAmount')
      .addSelect('order.status', 'status')
      .addSelect('order.deliveryCost', 'deliveryCost')
      .addSelect('order.deliveryCharged', 'deliveryCharged')
      .addSelect('ad.id', 'adId')
      .addSelect('item.id', 'itemId')
      .addSelect('item.productId', 'productId')
      .addSelect('item.productName', 'productName')
      .addSelect('item.quantity', 'quantity')
      .addSelect('item.unitSalePrice', 'unitSalePrice')
      .addSelect('item.unitCost', 'unitCost')
      .where('order.status = :status', { status: OrderStatus.DELIVERED })
      .andWhere('order.deliveredAt IS NOT NULL')
      .orderBy('order.deliveredAt', 'ASC')
      .addOrderBy('order.id', 'ASC')
      .addOrderBy('item.id', 'ASC');

    this.applyRange(query, range, 'order.deliveredAt');
    if (adId !== undefined) {
      query.andWhere('ad.id = :adId', { adId });
    }

    const rows = await query.getRawMany<ReportOrderRow>();
    const grouped = new Map<number, ReportOrderRow[]>();

    for (const row of rows) {
      const id = Number(row.orderId);
      const orderRows = grouped.get(id) ?? [];
      orderRows.push(row);
      grouped.set(id, orderRows);
    }

    return Array.from(grouped.values()).map((orderRows) => {
      const first = orderRows[0];
      const items = orderRows
        .filter((row) => row.itemId !== null && row.productId !== null)
        .map((row) => ({
          productId: Number(row.productId),
          productName: row.productName ?? '',
          quantity: Number(row.quantity),
          unitSalePrice: row.unitSalePrice ?? '0',
          unitCost: row.unitCost ?? '0',
        }));
      const deliveryCost = first.deliveryCost ?? '0';
      const deliveryCharged = first.deliveryCharged ?? '0';
      const deliveryCostCents = this.financeService.toCents(deliveryCost);
      const deliveryChargedCents = this.financeService.toCents(deliveryCharged);
      const financials = this.financeService.calculateOrderFinancials(
        items,
        deliveryCharged,
        deliveryCost,
      );
      const products = this.financeService.allocateOrderProducts(
        items,
        deliveryCostCents,
        deliveryChargedCents,
      );

      return {
        id: Number(first.orderId),
        isPaymentReceived: first.isPaymentReceived,
        totalAmountCents: this.financeService.toCents(first.totalAmount),
        date: formatDateInTimeZone(new Date(first.deliveredAt)),
        status: first.status,
        adId: first.adId === null ? null : Number(first.adId),
        deliveryCost,
        deliveryCharged,
        items,
        products,
        productSalesCents: financials.productSalesCents,
        productCostCents: financials.productCostCents,
        deliveryCostCents,
        deliveryChargedCents,
        productProfitCents: financials.productProfitCents,
        profitBeforeAdvertisingCents: financials.profitBeforeAdvertisingCents,
      };
    });
  }

  private async getWindsorAdSpend(
    range: ResolvedDateRange,
  ): Promise<WindsorAdDailySpend[]> {
    const query = this.dataSource
      .getRepository(WindsorAdDailySpend)
      .createQueryBuilder('spend')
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

  private async getAdvertisingAllocations(
    orders: ReportOrder[],
    windsorSpend: WindsorAdDailySpend[],
  ): Promise<AdvertisingAllocations> {
    const byOrder = new Map<number, number>();
    const byProduct = new Map<string, number>();
    let allocatedSpendCents = 0;
    let unallocatedSpendCents = 0;
    const orderGroups = new Map<string, ReportOrder[]>();

    for (const order of orders) {
      if (order.adId === null) {
        continue;
      }
      const key = String(order.adId);
      const group = orderGroups.get(key) ?? [];
      group.push(order);
      orderGroups.set(key, group);
    }

    const spendByAd = new Map<number, number>();
    let windsorSpendCents = 0;
    for (const spend of windsorSpend) {
      const amountCents = this.financeService.toCents(spend.amount);
      spendByAd.set(spend.adId, (spendByAd.get(spend.adId) ?? 0) + amountCents);
      windsorSpendCents += amountCents;
    }

    const addAllocation = (
      spendCents: number,
      eligibleOrders: ReportOrder[],
    ) => {
      const result = this.financeService.allocateAdvertisingSpend(
        spendCents,
        eligibleOrders.map((order) => ({
          orderId: order.id,
          productIds: order.products.map((product) => product.productId),
        })),
      );
      allocatedSpendCents += spendCents - result.unallocatedCents;
      unallocatedSpendCents += result.unallocatedCents;

      for (const [orderId, cents] of result.allocationByOrder) {
        byOrder.set(orderId, (byOrder.get(orderId) ?? 0) + cents);
      }
      for (const [productId, cents] of result.allocationByProduct) {
        byProduct.set(productId, (byProduct.get(productId) ?? 0) + cents);
      }
    };

    for (const [adId, spendCents] of spendByAd) {
      const eligibleOrders = orderGroups.get(String(adId)) ?? [];
      addAllocation(spendCents, eligibleOrders);
    }

    return {
      byOrder,
      byProduct,
      allocatedSpendCents,
      unallocatedSpendCents,
      windsorSpendCents,
    };
  }

  private aggregateProducts(
    orders: ReportOrder[],
    allocations: AdvertisingAllocations,
  ): ProductTotals[] {
    const totals = new Map<string, ProductTotals>();

    for (const order of orders) {
      for (const product of order.products) {
        const total = totals.get(product.productId) ?? {
          productId: product.productId,
          productName: product.productName,
          unitsSold: 0,
          orderIds: new Set<number>(),
          productRevenueCents: 0,
          productCostCents: 0,
          allocatedDeliveryCostCents: 0,
          allocatedDeliveryChargedCents: 0,
          allocatedAdvertisingSpendCents: 0,
        };
        total.unitsSold += product.quantity;
        total.orderIds.add(order.id);
        total.productRevenueCents += product.productSalesCents;
        total.productCostCents += product.productCostCents;
        total.allocatedDeliveryCostCents += product.allocatedDeliveryCostCents;
        total.allocatedDeliveryChargedCents +=
          product.allocatedDeliveryChargedCents;
        totals.set(product.productId, total);
      }
    }

    for (const [productId, cents] of allocations.byProduct) {
      const total = totals.get(productId);
      if (total) {
        total.allocatedAdvertisingSpendCents += cents;
      }
    }

    return Array.from(totals.values()).map((total) => ({
      ...total,
      orderIds: total.orderIds,
    }));
  }

  private formatProduct(product: ProductTotals) {
    const productProfitCents =
      product.productRevenueCents -
      product.productCostCents -
      product.allocatedDeliveryCostCents;
    const profitBeforeAdvertisingCents =
      productProfitCents + product.allocatedDeliveryChargedCents;

    return {
      productId: Number(product.productId),
      productName: product.productName,
      unitsSold: product.unitsSold,
      orderCount: product.orderIds.size,
      productRevenue: this.financeService.fromCents(
        product.productRevenueCents,
      ),
      productCost: this.financeService.fromCents(product.productCostCents),
      allocatedDeliveryCost: this.financeService.fromCents(
        product.allocatedDeliveryCostCents,
      ),
      allocatedDeliveryCharged: this.financeService.fromCents(
        product.allocatedDeliveryChargedCents,
      ),
      customerTotal: this.financeService.fromCents(
        product.productRevenueCents + product.allocatedDeliveryChargedCents,
      ),
      productProfit: this.financeService.fromCents(productProfitCents),
      profitBeforeAdvertising: this.financeService.fromCents(
        profitBeforeAdvertisingCents,
      ),
      allocatedAdvertisingSpend: this.financeService.fromCents(
        product.allocatedAdvertisingSpendCents,
      ),
      netProfitAfterAdvertising: this.financeService.fromCents(
        profitBeforeAdvertisingCents - product.allocatedAdvertisingSpendCents,
      ),
      dateBasis: 'deliveredAt',
    };
  }

  async getSummary(range: ResolvedDateRange) {
    const [orderStatus, orders, windsorSpend] = await Promise.all([
      this.getOrderStatuses(range),
      this.getDeliveredOrders(range),
      this.getWindsorAdSpend(range),
    ]);
    const allocations = await this.getAdvertisingAllocations(
      orders,
      windsorSpend,
    );
    const productSalesCents = orders.reduce(
      (total, order) => total + order.productSalesCents,
      0,
    );
    const productCostCents = orders.reduce(
      (total, order) => total + order.productCostCents,
      0,
    );
    const deliveryCostCents = orders.reduce(
      (total, order) => total + order.deliveryCostCents,
      0,
    );
    const deliveryChargedCents = orders.reduce(
      (total, order) => total + order.deliveryChargedCents,
      0,
    );
    const profitBeforeAdvertisingCents = orders.reduce(
      (total, order) => total + order.profitBeforeAdvertisingCents,
      0,
    );
    const unreceived = orders.filter((order) => !order.isPaymentReceived);
    const financials = {
      productRevenue: this.financeService.fromCents(productSalesCents),
      productCost: this.financeService.fromCents(productCostCents),
      customerTotal: this.financeService.fromCents(
        productSalesCents + deliveryChargedCents,
      ),
      actualDeliveryCost: this.financeService.fromCents(deliveryCostCents),
      deliveryCost: this.financeService.fromCents(deliveryCostCents),
      deliveryCharged: this.financeService.fromCents(deliveryChargedCents),
      productProfit: this.financeService.fromCents(
        productSalesCents - productCostCents - deliveryCostCents,
      ),
      profitBeforeAdvertising: this.financeService.fromCents(
        profitBeforeAdvertisingCents,
      ),
      advertisingSpend: this.financeService.fromCents(
        allocations.windsorSpendCents,
      ),
      allocatedAdvertisingSpend: this.financeService.fromCents(
        allocations.allocatedSpendCents,
      ),
      unallocatedAdvertisingSpend: this.financeService.fromCents(
        allocations.unallocatedSpendCents,
      ),
      netProfitAfterAdvertising: this.financeService.fromCents(
        profitBeforeAdvertisingCents - allocations.windsorSpendCents,
      ),
    };
    return {
      ...orderStatus,
      dateBasis: 'deliveredAt',
      orderStatusDateBasis: 'createdAt',
      advertisingSpendDateBasis: 'Windsor daily spend date',
      summary: {
        totalOrders: orderStatus.total,
        deliveredOrders: orders.length,
        pendingOrders: orderStatus.pending,
        cancelledOrders: orderStatus.cancelled,
        unreceivedOrders: unreceived.length,
        grossUnreceivedAmount: this.financeService.fromCents(
          unreceived.reduce((sum, o) => sum + o.totalAmountCents, 0),
        ),
        ...financials,
      },
      financials,
      productCount: this.aggregateProducts(orders, allocations).length,
    };
  }

  async getCollections(range: ResolvedDateRange) {
    const query = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('o')
      .select('COUNT(*)', 'count')
      .addSelect('COALESCE(SUM(o.totalAmount),0)', 'amount')
      .where('o.status = :status', { status: OrderStatus.DELIVERED })
      .andWhere('o.isPaymentReceived = false');
    this.applyRange(query, range, 'o.deliveredAt');
    const row = await query.getRawOne<{ count: string; amount: string }>();
    return {
      dateBasis: 'deliveredAt',
      unreceivedOrders: Number(row?.count ?? 0),
      grossUnreceivedAmount: this.financeService.fromCents(
        this.financeService.toCents(row?.amount ?? 0),
      ),
    };
  }

  async getOrderStatusDistribution(range: ResolvedDateRange) {
    return {
      ...(await this.getOrderStatuses(range)),
      dateBasis: 'createdAt',
    };
  }

  async getDeliveryMetrics(range: ResolvedDateRange) {
    const [statuses, orders] = await Promise.all([
      this.getOrderStatuses(range),
      this.getDeliveredOrders(range),
    ]);
    const deliveryCostCents = orders.reduce(
      (total, order) => total + order.deliveryCostCents,
      0,
    );
    const deliveryChargedCents = orders.reduce(
      (total, order) => total + order.deliveryChargedCents,
      0,
    );

    return {
      deliveredOrders: orders.length,
      totalDeliveryCost: this.financeService.fromCents(deliveryCostCents),
      totalDeliveryCharged: this.financeService.fromCents(deliveryChargedCents),
      deliveryRateDateBasis: 'createdAt',
      deliveryRate:
        statuses.total > 0
          ? ((statuses.delivered / statuses.total) * 100).toFixed(2)
          : '0.00',
      dateBasis: 'deliveredAt',
    };
  }

  async getProductPerformance(range: ResolvedDateRange, limit = 5) {
    const [orders, windsorSpend] = await Promise.all([
      this.getDeliveredOrders(range),
      this.getWindsorAdSpend(range),
    ]);
    const allocations = await this.getAdvertisingAllocations(
      orders,
      windsorSpend,
    );
    const products = this.aggregateProducts(orders, allocations).map(
      (product) => this.formatProduct(product),
    );
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));

    return {
      byUnits: [...products]
        .sort(
          (left, right) =>
            right.unitsSold - left.unitsSold ||
            right.orderCount - left.orderCount,
        )
        .slice(0, safeLimit),
      byRevenue: [...products]
        .sort(
          (left, right) =>
            Number(right.productRevenue) - Number(left.productRevenue),
        )
        .slice(0, safeLimit),
      byProfit: [...products]
        .sort(
          (left, right) =>
            Number(right.profitBeforeAdvertising) -
            Number(left.profitBeforeAdvertising),
        )
        .slice(0, safeLimit),
      advertisingSpend: this.financeService.fromCents(
        allocations.windsorSpendCents,
      ),
      allocatedAdvertisingSpend: this.financeService.fromCents(
        allocations.allocatedSpendCents,
      ),
      unallocatedAdvertisingSpend: this.financeService.fromCents(
        allocations.unallocatedSpendCents,
      ),
      advertisingSpendCoverage:
        'Windsor daily records since sync start; lifetime totals excluded',
      dateBasis: 'deliveredAt',
    };
  }

  async getTopProducts(range: ResolvedDateRange, limit = 5) {
    const productPerformance = await this.getProductPerformance(range, limit);
    return productPerformance.byRevenue.map((product) => ({
      productId: product.productId,
      productName: product.productName,
      unitsSold: product.unitsSold,
      orderCount: product.orderCount,
      revenue: product.productRevenue,
      cost: product.productCost,
      allocatedDeliveryCost: product.allocatedDeliveryCost,
      allocatedAdvertisingSpend: product.allocatedAdvertisingSpend,
      profit: product.profitBeforeAdvertising,
      productProfit: product.productProfit,
      profitBeforeAdvertising: product.profitBeforeAdvertising,
      allocatedDeliveryCharged: product.allocatedDeliveryCharged,
      customerTotal: product.customerTotal,
      netProfitAfterAdvertising: product.netProfitAfterAdvertising,
      dateBasis: product.dateBasis,
    }));
  }

  async getSalesByDay(range: ResolvedDateRange) {
    const [orders, windsorSpend] = await Promise.all([
      this.getDeliveredOrders(range),
      this.getWindsorAdSpend(range),
    ]);
    const daily = new Map<
      string,
      {
        productRevenueCents: number;
        deliveryChargedCents: number;
        productCostCents: number;
        deliveryCostCents: number;
        profitBeforeAdvertisingCents: number;
        windsorAdvertisingSpendCents: number;
      }
    >();
    const getDay = (date: string) => {
      const day = daily.get(date) ?? {
        productRevenueCents: 0,
        deliveryChargedCents: 0,
        productCostCents: 0,
        deliveryCostCents: 0,
        profitBeforeAdvertisingCents: 0,
        windsorAdvertisingSpendCents: 0,
      };
      daily.set(date, day);
      return day;
    };

    for (const order of orders) {
      const day = getDay(order.date);
      day.productRevenueCents += order.productSalesCents;
      day.deliveryChargedCents += order.deliveryChargedCents;
      day.productCostCents += order.productCostCents;
      day.deliveryCostCents += order.deliveryCostCents;
      day.profitBeforeAdvertisingCents += order.profitBeforeAdvertisingCents;
    }

    for (const spend of windsorSpend) {
      const day = getDay(spend.date);
      day.windsorAdvertisingSpendCents += this.financeService.toCents(
        spend.amount,
      );
    }

    if (range.fromDate && range.toDate) {
      let date = range.fromDate;
      while (date <= range.toDate) {
        getDay(date);
        date = nextCalendarDate(date);
      }
    }

    return Array.from(daily.entries())
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([date, day]) => {
        const totalRevenueCents =
          day.productRevenueCents + day.deliveryChargedCents;

        return {
          date,
          sales: this.financeService.fromCents(totalRevenueCents),
          customerTotal: this.financeService.fromCents(totalRevenueCents),
          productProfit: this.financeService.fromCents(
            day.profitBeforeAdvertisingCents - day.deliveryChargedCents,
          ),
          productRevenue: this.financeService.fromCents(
            day.productRevenueCents,
          ),
          deliveryCharged: this.financeService.fromCents(
            day.deliveryChargedCents,
          ),
          productCost: this.financeService.fromCents(day.productCostCents),
          deliveryCost: this.financeService.fromCents(day.deliveryCostCents),
          profitBeforeAdvertising: this.financeService.fromCents(
            day.profitBeforeAdvertisingCents,
          ),
          windsorAdvertisingSpend: this.financeService.fromCents(
            day.windsorAdvertisingSpendCents,
          ),
          advertisingSpend: this.financeService.fromCents(
            day.windsorAdvertisingSpendCents,
          ),
          netProfitAfterAdvertising: this.financeService.fromCents(
            day.profitBeforeAdvertisingCents - day.windsorAdvertisingSpendCents,
          ),
          dateBasis: 'deliveredAt',
          advertisingSpendDateBasis: 'Windsor source date dimension',
        };
      });
  }
}
