import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { Order } from '../orders/entities/order.entity.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';
import { Ad } from '../ads/entities/ad.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { FinanceService } from '../finance/finance.service.js';

interface DailyMetrics {
  spendCents: number;
  deliveredOrders: number;
  productSalesCents: number;
  productCostCents: number;
  deliveryCostCents: number;
  deliveryChargedCents: number;
  allocatedAdSpendCents: number;
  netProfitCents: number;
}

function parseDate(dateValue: string): string {
  const date = dateValue.slice(0, 10);
  const parsed = new Date(`${date}T00:00:00.000Z`);

  if (
    dateValue !== date ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new BadRequestException('Dates must be valid ISO calendar dates');
  }

  return date;
}

function beirutMidnight(dateValue: string): Date {
  const date = parseDate(dateValue);
  const utcMidnight = new Date(`${date}T00:00:00.000Z`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Beirut',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(utcMidnight);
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

  return new Date(utcMidnight.getTime() - (localTimeAsUtc - utcMidnight.getTime()));
}

function shiftDate(dateValue: string, days: number): string {
  const date = new Date(`${parseDate(dateValue)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatBeirutDate(date: Date): string {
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

@Injectable()
export class AdvertisingPerformanceService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly financeService: FinanceService,
  ) {}

  async getDailyPerformance(adId: number, from?: string, to?: string) {
    const fromDate = from ? parseDate(from) : undefined;
    const toDate = to ? parseDate(to) : undefined;

    if (fromDate && toDate && fromDate > toDate) {
      throw new BadRequestException('The start date must not be after the end date');
    }

    const orderQuery = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.items', 'item')
      .innerJoin('order.ad', 'ad', 'ad.id = :adId', { adId })
      .where('order.status = :status', { status: OrderStatus.DELIVERED })
      .select([
        'order.id',
        'order.createdAt',
        'order.deliveryCost',
        'order.deliveryCharged',
        'item.id',
        'item.productId',
        'item.quantity',
        'item.unitCost',
        'item.unitSalePrice',
      ])
      .orderBy('order.createdAt', 'ASC');

    if (fromDate) {
      orderQuery.andWhere('order.createdAt >= :from', {
        from: beirutMidnight(fromDate),
      });
    }
    if (toDate) {
      orderQuery.andWhere('order.createdAt < :to', {
        to: beirutMidnight(shiftDate(toDate, 1)),
      });
    }

    const expenseQuery = this.dataSource
      .getRepository(AdvertisingExpense)
      .createQueryBuilder('expense')
      .where('expense.adId = :adId', { adId })
      .orderBy('expense.date', 'ASC');

    if (fromDate) {
      expenseQuery.andWhere('expense.date >= :from', { from: fromDate });
    }
    if (toDate) {
      expenseQuery.andWhere('expense.date <= :to', { to: toDate });
    }

    const [orders, expenses] = await Promise.all([
      orderQuery.getMany(),
      expenseQuery.getMany(),
    ]);

    const ordersByDate = new Map<string, Order[]>();
    for (const order of orders) {
      const date = formatBeirutDate(order.createdAt);
      const dayOrders = ordersByDate.get(date) ?? [];
      dayOrders.push(order);
      ordersByDate.set(date, dayOrders);
    }

    const expensesByDate = new Map<string, AdvertisingExpense[]>();
    for (const expense of expenses) {
      const dayExpenses = expensesByDate.get(expense.date) ?? [];
      dayExpenses.push(expense);
      expensesByDate.set(expense.date, dayExpenses);
    }

    const dateSet = new Set([
      ...ordersByDate.keys(),
      ...expensesByDate.keys(),
    ]);

    if (fromDate && toDate) {
      let date = fromDate;
      while (date <= toDate) {
        dateSet.add(date);
        date = shiftDate(date, 1);
      }
    }

    const dates = Array.from(dateSet).sort();
    const dailyData: DailyMetrics[] = dates.map((date) => {
      const dayOrders = ordersByDate.get(date) ?? [];
      const dayExpenses = expensesByDate.get(date) ?? [];
      const spendCents = dayExpenses.reduce(
        (total, expense) =>
          total + this.financeService.toCents(expense.amount),
        0,
      );
      const allocation = this.financeService.allocateAdvertisingSpend(
        spendCents,
        dayOrders.map((order) => ({
          orderId: order.id,
          productIds: Array.from(
            new Set(order.items.map((item) => String(item.productId))),
          ),
        })),
      );

      let productSalesCents = 0;
      let productCostCents = 0;
      let deliveryCostCents = 0;
      let deliveryChargedCents = 0;

      for (const order of dayOrders) {
        for (const item of order.items) {
          productSalesCents +=
            this.financeService.toCents(item.unitSalePrice) * item.quantity;
          productCostCents +=
            this.financeService.toCents(item.unitCost) * item.quantity;
        }
        deliveryCostCents += this.financeService.toCents(order.deliveryCost);
        deliveryChargedCents += this.financeService.toCents(
          order.deliveryCharged,
        );
      }

      const allocatedAdSpendCents = Array.from(
        allocation.allocationByOrder.values(),
      ).reduce((total, cents) => total + cents, 0);

      return {
        spendCents,
        deliveredOrders: dayOrders.length,
        productSalesCents,
        productCostCents,
        deliveryCostCents,
        deliveryChargedCents,
        allocatedAdSpendCents,
        netProfitCents:
          productSalesCents +
          deliveryChargedCents -
          productCostCents -
          deliveryCostCents -
          allocatedAdSpendCents,
      };
    });

    const total = dailyData.reduce(
      (summary, day) => ({
        spendCents: summary.spendCents + day.spendCents,
        deliveredOrders: summary.deliveredOrders + day.deliveredOrders,
        productSalesCents: summary.productSalesCents + day.productSalesCents,
        productCostCents: summary.productCostCents + day.productCostCents,
        deliveryCostCents: summary.deliveryCostCents + day.deliveryCostCents,
        deliveryChargedCents:
          summary.deliveryChargedCents + day.deliveryChargedCents,
        allocatedAdSpendCents:
          summary.allocatedAdSpendCents + day.allocatedAdSpendCents,
        netProfitCents: summary.netProfitCents + day.netProfitCents,
      }),
      {
        spendCents: 0,
        deliveredOrders: 0,
        productSalesCents: 0,
        productCostCents: 0,
        deliveryCostCents: 0,
        deliveryChargedCents: 0,
        allocatedAdSpendCents: 0,
        netProfitCents: 0,
      },
    );

    return {
      adId,
      period: { from: fromDate ?? null, to: toDate ?? null },
      dailyData: dailyData.map((day, index) => ({
        date: dates[index],
        spend: this.financeService.fromCents(day.spendCents),
        deliveredOrders: day.deliveredOrders,
        productSales: this.financeService.fromCents(day.productSalesCents),
        productCost: this.financeService.fromCents(day.productCostCents),
        deliveryCost: this.financeService.fromCents(day.deliveryCostCents),
        deliveryCharged: this.financeService.fromCents(
          day.deliveryChargedCents,
        ),
        netProfit: this.financeService.fromCents(day.netProfitCents),
        allocatedAdSpend: this.financeService.fromCents(
          day.allocatedAdSpendCents,
        ),
        unallocatedSpend: this.financeService.fromCents(
          day.spendCents - day.allocatedAdSpendCents,
        ),
      })),
      summary: {
        totalDays: dates.length,
        totalSpend: this.financeService.fromCents(total.spendCents),
        totalDeliveredOrders: total.deliveredOrders,
        totalProductSales: this.financeService.fromCents(
          total.productSalesCents,
        ),
        totalProductCost: this.financeService.fromCents(
          total.productCostCents,
        ),
        totalDeliveryCost: this.financeService.fromCents(
          total.deliveryCostCents,
        ),
        totalDeliveryCharged: this.financeService.fromCents(
          total.deliveryChargedCents,
        ),
        totalAllocatedAdSpend: this.financeService.fromCents(
          total.allocatedAdSpendCents,
        ),
        unallocatedAdSpend: this.financeService.fromCents(
          total.spendCents - total.allocatedAdSpendCents,
        ),
        totalNetProfit: this.financeService.fromCents(total.netProfitCents),
      },
    };
  }

  async getAllAdsPerformance(from?: string, to?: string) {
    const ads = await this.dataSource.getRepository(Ad).find();
    return Promise.all(
      ads.map((ad) => this.getDailyPerformance(ad.id, from, to)),
    );
  }
}
