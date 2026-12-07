import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { Order } from '../orders/entities/order.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { FinanceService } from '../finance/finance.service.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';

interface DatePreset {
  label: string;
  start: string | null;
  end: string | null;
}

function shiftDate(dateValue: string, days: number): string {
  const date = new Date(`${dateValue.slice(0, 10)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function getBeirutDate(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Beirut',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function dateBoundary(value: string, exclusiveEnd = false): Date {
  const dateOnly = value.slice(0, 10);
  const date = new Date(`${dateOnly}T00:00:00.000Z`);

  if (
    value !== dateOnly ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dateOnly) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== dateOnly
  ) {
    throw new BadRequestException('Dates must be valid ISO calendar dates');
  }

  if (exclusiveEnd) {
    date.setUTCDate(date.getUTCDate() + 1);
  }

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Beirut',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, Number(value)]),
  );
  const localTimeAsUtc = Date.UTC(
    values.year,
    values.month - 1,
    values.day,
    values.hour,
    values.minute,
    values.second,
  );

  return new Date(date.getTime() - (localTimeAsUtc - date.getTime()));
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly financeService: FinanceService,
  ) {}

  getDatePresets(range: string, from?: string, to?: string): DatePreset {
    const today = getBeirutDate();
    const currentMonthStart = `${today.slice(0, 7)}-01`;
    const previousMonthEnd = shiftDate(currentMonthStart, -1);
    const previousMonthStart = `${previousMonthEnd.slice(0, 7)}-01`;
    const presets: Record<string, DatePreset> = {
      today: {
        label: 'Today',
        start: today,
        end: today,
      },
      yesterday: {
        label: 'Yesterday',
        start: shiftDate(today, -1),
        end: shiftDate(today, -1),
      },
      'last-6-days': {
        label: 'Last 6 days',
        start: shiftDate(today, -5),
        end: today,
      },
      'last-7-days': {
        label: 'Last 7 days',
        start: shiftDate(today, -6),
        end: today,
      },
      'last-14-days': {
        label: 'Last 14 days',
        start: shiftDate(today, -13),
        end: today,
      },
      'last-30-days': {
        label: 'Last 30 days',
        start: shiftDate(today, -29),
        end: today,
      },
      thismonth: {
        label: 'This month',
        start: currentMonthStart,
        end: today,
      },
      lastmonth: {
        label: 'Last month',
        start: previousMonthStart,
        end: previousMonthEnd,
      },
      'all-time': {
        label: 'All time',
        start: null,
        end: null,
      },
      custom: {
        label: 'Custom range',
        start: from ?? null,
        end: to ?? null,
      },
    };

    const preset = presets[range];
    if (!preset) {
      throw new BadRequestException(`Unsupported report range: ${range}`);
    }

    if (range === 'custom' && !from && !to) {
      throw new BadRequestException(
        'Custom date ranges require a from date, a to date, or both',
      );
    }

    if (from) {
      dateBoundary(from);
    }
    if (to) {
      dateBoundary(to);
    }
    if (from && to && from > to) {
      throw new BadRequestException('The start date must not be after the end date');
    }

    return preset;
  }

  async getOrderStatusDistribution(
    from?: string,
    to?: string,
  ) {
    const query = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .select('order.status', 'status')
      .addSelect('COUNT(order.id)', 'count');

    if (from) {
      query.andWhere('order.createdAt >= :from', {
        from: dateBoundary(from),
      });
    }
    if (to) {
      query.andWhere('order.createdAt < :to', {
        to: dateBoundary(to, true),
      });
    }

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

  async getDeliveryMetrics(
    from?: string,
    to?: string,
  ) {
    const repository = this.dataSource.getRepository(Order);
    const allOrdersQuery = repository.createQueryBuilder('order');
    const deliveredOrdersQuery = repository
      .createQueryBuilder('order')
      .where('order.status = :status', { status: OrderStatus.DELIVERED });

    for (const query of [allOrdersQuery, deliveredOrdersQuery]) {
      if (from) {
        query.andWhere('order.createdAt >= :from', {
          from: dateBoundary(from),
        });
      }
      if (to) {
        query.andWhere('order.createdAt < :to', {
          to: dateBoundary(to, true),
        });
      }
    }

    const [eligibleOrders, deliveredOrders] = await Promise.all([
      allOrdersQuery.getCount(),
      deliveredOrdersQuery
        .select(['order.deliveryCost', 'order.deliveryCharged'])
        .getMany(),
    ]);

    let deliveryCostCents = 0;
    let deliveryChargedCents = 0;
    for (const order of deliveredOrders) {
      deliveryCostCents += this.financeService.toCents(order.deliveryCost);
      deliveryChargedCents += this.financeService.toCents(
        order.deliveryCharged,
      );
    }

    return {
      deliveredOrders: deliveredOrders.length,
      totalDeliveryCost: this.financeService.fromCents(deliveryCostCents),
      totalDeliveryCharged: this.financeService.fromCents(
        deliveryChargedCents,
      ),
      deliveryRate:
        eligibleOrders > 0
          ? ((deliveredOrders.length / eligibleOrders) * 100).toFixed(2)
          : '0.00',
    };
  }

  async getTopProducts(
    from?: string,
    to?: string,
    limit: number = 5,
  ) {
    const query = this.dataSource
      .getRepository(OrderItem)
      .createQueryBuilder('item')
      .innerJoin('item.order', 'order')
      .select('item.productId', 'productId')
      .addSelect('item.productName', 'productName')
      .addSelect(
        'SUM(item.quantity * item.unitSalePrice)',
        'totalRevenue',
      )
      .addSelect('SUM(item.quantity * item.unitCost)', 'totalCost')
      .where('order.status = :status', { status: OrderStatus.DELIVERED });

    if (from) {
      query.andWhere('order.createdAt >= :from', {
        from: dateBoundary(from),
      });
    }
    if (to) {
      query.andWhere('order.createdAt < :to', {
        to: dateBoundary(to, true),
      });
    }

    const products = await query
      .groupBy('item.productId')
      .addGroupBy('item.productName')
      .orderBy('SUM(item.quantity * item.unitSalePrice)', 'DESC')
      .limit(Math.max(1, Math.min(100, Math.trunc(limit))))
      .getRawMany<{
        productId: number;
        productName: string;
        totalRevenue: string;
        totalCost: string;
      }>();

    return products.map((product) => {
      const revenueCents = this.financeService.toCents(product.totalRevenue);
      const costCents = this.financeService.toCents(product.totalCost);

      return {
        productId: product.productId,
        productName: product.productName,
        revenue: this.financeService.fromCents(revenueCents),
        cost: this.financeService.fromCents(costCents),
        profit: this.financeService.fromCents(revenueCents - costCents),
      };
    });
  }

  async getSalesByDay(
    from?: string,
    to?: string,
  ) {
    const orderQuery = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .select('DATE(order.createdAt)', 'date')
      .addSelect('SUM(order.totalAmount)', 'totalAmount')
      .addSelect('SUM(order.deliveryCost)', 'deliveryCost')
      .addSelect('SUM(order.deliveryCharged)', 'deliveryCharged')
      .where('order.status = :status', { status: OrderStatus.DELIVERED });
    const itemQuery = this.dataSource
      .getRepository(OrderItem)
      .createQueryBuilder('item')
      .innerJoin('item.order', 'order')
      .select('DATE(order.createdAt)', 'date')
      .addSelect('SUM(item.quantity * item.unitCost)', 'productCost')
      .where('order.status = :status', { status: OrderStatus.DELIVERED });

    for (const query of [orderQuery, itemQuery]) {
      if (from) {
        query.andWhere('order.createdAt >= :from', {
          from: dateBoundary(from),
        });
      }
      if (to) {
        query.andWhere('order.createdAt < :to', {
          to: dateBoundary(to, true),
        });
      }
    }

    const [orders, costs] = await Promise.all([
      orderQuery.groupBy('DATE(order.createdAt)').orderBy('date', 'ASC')
        .getRawMany<{
          date: string;
          totalAmount: string;
          deliveryCost: string;
          deliveryCharged: string;
        }>(),
      itemQuery.groupBy('DATE(order.createdAt)')
        .getRawMany<{ date: string; productCost: string }>(),
    ]);
    const costByDate = new Map(
      costs.map((row) => [
        row.date,
        this.financeService.toCents(row.productCost),
      ]),
    );

    return orders.map((order) => {
      const totalAmountCents = this.financeService.toCents(order.totalAmount);
      const deliveryCostCents = this.financeService.toCents(
        order.deliveryCost,
      );
      const productCostCents = costByDate.get(order.date) ?? 0;

      return {
        date: order.date,
        sales: this.financeService.fromCents(totalAmountCents),
        deliveryCost: this.financeService.fromCents(deliveryCostCents),
        deliveryCharged: this.financeService.fromCents(
          this.financeService.toCents(order.deliveryCharged),
        ),
        netProfit: this.financeService.fromCents(
          totalAmountCents - productCostCents - deliveryCostCents,
        ),
      };
    });
  }

}
