import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { Order } from '../orders/entities/order.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { FinanceService } from '../finance/finance.service.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';

function getBeirutMidnight(dateStr: string): Date {
  const date = new Date(dateStr);
  const beirutStr = new Date(
    date.toLocaleString('en-US', { timeZone: 'Asia/Beirut' }),
  ).toISOString();
  const offsetMs = new Date(beirutStr).getTime() - new Date(dateStr).getTime();
  const midnight = new Date(new Date(dateStr).getTime() + offsetMs);
  midnight.setUTCHours(0, 0, 0, 0);
  return midnight;
}

function formatDate(date: Date): string {
  return date.toISOString().split('T')[0];
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly financeService: FinanceService,
  ) {}

  getDatePresets(range: string, from?: string, to?: string) {
    const beirutNow = new Date(
      new Date().toLocaleString('en-US', { timeZone: 'Asia/Beirut' }),
    );
    const presets: any = {
      today: {
        label: 'Today',
        start: getBeirutMidnight(formatDate(beirutNow)),
        end: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime() + 24 * 60 * 60 * 1000),
      },
      yesterday: {
        label: 'Yesterday',
        start: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime() - 24 * 60 * 60 * 1000),
        end: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime()),
      },
      'last-6-days': {
        label: 'Last 6 days',
        start: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime() - 5 * 24 * 60 * 60 * 1000),
        end: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime()),
      },
      'last-7-days': {
        label: 'Last 7 days',
        start: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime() - 6 * 24 * 60 * 60 * 1000),
        end: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime()),
      },
      'last-14-days': {
        label: 'Last 14 days',
        start: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime() - 13 * 24 * 60 * 60 * 1000),
        end: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime()),
      },
      'last-30-days': {
        label: 'Last 30 days',
        start: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime() - 29 * 24 * 60 * 60 * 1000),
        end: new Date(getBeirutMidnight(formatDate(beirutNow)).getTime()),
      },
      thismonth: {
        label: 'This month',
        start: new Date(beirutNow.getFullYear(), beirutNow.getMonth(), 1),
        end: new Date(beirutNow.getFullYear(), beirutNow.getMonth() + 1, 1),
      },
      lastmonth: {
        label: 'Last month',
        start: beirutNow.getMonth() === 0
          ? new Date(beirutNow.getFullYear(), 11, 1)
          : new Date(beirutNow.getFullYear(), beirutNow.getMonth() - 1, 1),
        end: beirutNow.getMonth() === 0
          ? new Date(beirutNow.getFullYear(), 12, 1)
          : new Date(beirutNow.getFullYear(), beirutNow.getMonth(), 1),
      },
      'all-time': {
        label: 'All time',
        start: null,
        end: null,
      },
      custom: {
        label: 'Custom range',
        start: from ? getBeirutMidnight(from) : null,
        end: to ? getBeirutMidnight(to) : null,
      },
    };

    return presets[range] || presets.custom;
  }

  async getOrderStatusDistribution(
    from?: string,
    to?: string,
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const where: any = {};
      if (from) where.createdAt = { ...where.createdAt, $gte: from };
      if (to) where.createdAt = { ...where.createdAt, $lte: to };

      const distribution = await this.dataSource.getRepository(Order).find({
        where,
        select: { status: true },
      });

      const statusCounts: Record<string, number> = {
        pending: 0,
        delivered: 0,
        cancelled: 0,
      };

      distribution.forEach((order) => {
        if (order.status === 'pending') statusCounts.pending++;
        if (order.status === 'delivered') statusCounts.delivered++;
        if (order.status === 'cancelled') statusCounts.cancelled++;
      });

      await queryRunner.release();

      return {
        pending: statusCounts.pending,
        delivered: statusCounts.delivered,
        cancelled: statusCounts.cancelled,
        total: distribution.length,
      };
    } catch (error) {
      await queryRunner.release();
      throw error;
    }
  }

  async getDeliveryMetrics(
    from?: string,
    to?: string,
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const where: any = {};
      if (from) where.deliveredAt = { ...where.deliveredAt, $gte: from };
      if (to) where.deliveredAt = { ...where.deliveredAt, $lte: to };

      const ordersQuery = this.dataSource
        .getRepository(Order)
        .createQueryBuilder('order')
        .where('order.status = :status', { status: OrderStatus.DELIVERED });

      if (from) {
        ordersQuery.andWhere('order.deliveredAt >= :from', { from });
      }
      if (to) {
        ordersQuery.andWhere('order.deliveredAt <= :to', { to });
      }

      const orders = await ordersQuery
        .select([
          'order.deliveredAt',
          'order.deliveryCost',
          'order.deliveryCharged',
        ])
        .getMany();

      let totalDeliveryCost = 0;
      let totalDeliveryCharged = 0;
      let deliveredCount = 0;

      orders.forEach((order) => {
        totalDeliveryCost += order.deliveryCost
          ? this.financeService.toCents(order.deliveryCost)
          : 0;
        totalDeliveryCharged += order.deliveryCharged
          ? this.financeService.toCents(order.deliveryCharged)
          : 0;
        deliveredCount++;
      });

      await queryRunner.release();

      return {
        deliveredOrders: deliveredCount,
        totalDeliveryCost: totalDeliveryCost
          ? this.financeService.fromCents(totalDeliveryCost)
          : '0.00',
        totalDeliveryCharged: totalDeliveryCharged
          ? this.financeService.fromCents(totalDeliveryCharged)
          : '0.00',
        deliveryRate: deliveredCount > 0 ? ((deliveredCount / deliveredCount) * 100).toFixed(2) : '0.00',
      };
    } catch (error) {
      await queryRunner.release();
      throw error;
    }
  }

  async getTopProducts(
    from?: string,
    to?: string,
    limit: number = 5,
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const where: any = {};
      if (from) where.createdAt = { ...where.createdAt, $gte: from };
      if (to) where.createdAt = { ...where.createdAt, $lte: to };

      const topProducts = await this.dataSource.getRepository(OrderItem).createQueryBuilder('item')
        .select('item.productId', 'productId')
        .addSelect('item.productName', 'productName')
        .addSelect(
          'SUM(item.quantity * item.unitSalePrice)',
          'totalRevenue',
        )
        .addSelect(
          'SUM(item.quantity * item.unitCost)',
          'totalCost',
        )
        .where('order.status = :status', { status: 'delivered' })
        .andWhere('order.createdAt >= :from', { from })
        .andWhere('order.createdAt <= :to', { to })
        .groupBy('item.productId')
        .addGroupBy('item.productName')
        .orderBy('totalRevenue', 'DESC')
        .limit(limit)
        .getRawMany();

      await queryRunner.release();

      return topProducts.map((tp: any) => ({
        productId: tp.productId,
        productName: tp.productName,
        revenue: this.financeService.fromCents(tp.totalRevenue),
        cost: this.financeService.fromCents(tp.totalCost),
        profit: this.financeService.fromCents(
          Number(tp.totalRevenue) - Number(tp.totalCost),
        ),
      }));
    } catch (error) {
      await queryRunner.release();
      throw error;
    }
  }

  async getSalesByDay(
    from?: string,
    to?: string,
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const where: any = {};
      if (from) where.createdAt = { ...where.createdAt, $gte: from };
      if (to) where.createdAt = { ...where.createdAt, $lte: to };

      const salesData = await this.dataSource.getRepository(Order).createQueryBuilder('order')
        .select('DATE(order.createdAt)', 'date')
        .addSelect('SUM(order.totalAmount)', 'totalSales')
        .addSelect('SUM(order.deliveryCost)', 'totalDeliveryCost')
        .addSelect('SUM(order.deliveryCharged)', 'totalDeliveryCharged')
        .where('order.status = :status', { status: 'delivered' })
        .andWhere('order.createdAt >= :from', { from })
        .andWhere('order.createdAt <= :to', { to })
        .groupBy('DATE(order.createdAt)')
        .addGroupBy('order.deliveryCost')
        .addGroupBy('order.deliveryCharged')
        .orderBy('date', 'ASC')
        .getRawMany();

      await queryRunner.release();

      return salesData.map((sd: any) => ({
        date: sd.date,
        sales: this.financeService.fromCents(sd.totalSales),
        deliveryCost: this.financeService.fromCents(sd.totalDeliveryCost),
        deliveryCharged: this.financeService.fromCents(sd.totalDeliveryCharged),
        netProfit: this.financeService.fromCents(
          Number(sd.totalSales) -
          Number(sd.totalDeliveryCost) -
          Number(sd.totalDeliveryCharged),
        ),
      }));
    } catch (error) {
      await queryRunner.release();
      throw error;
    }
  }

  async getAdvertisingPerformance(
    adId: number,
    from: string,
    to: string,
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Get daily ad expenses
      const adExpenses = await this.dataSource.getRepository(AdvertisingExpense).find({
        where: {
          adId,
          date: (() => {
            const conditions: any = {};
            if (from) conditions.gte = from;
            if (to) conditions.lte = to;
            return conditions;
          })(),
        },
        order: { date: 'ASC' },
      });

      let totalSpend = 0;
      for (const expense of adExpenses) {
        totalSpend += this.financeService.toCents(expense.amount);
      }

      // Get delivered orders for this ad in the period
      const orders = await this.dataSource.getRepository(Order).createQueryBuilder('order')
        .innerJoin('order.ad', 'ad', 'ad.id = :adId', { adId })
        .innerJoin('order.items', 'item')
        .where('order.status = :status', { status: 'delivered' })
        .andWhere('order.createdAt >= :from', { from })
        .andWhere('order.createdAt <= :to', { to })
        .select(['order.id', 'order.createdAt', 'order.deliveryCost', 'order.deliveryCharged', 'order.totalAmount'])
        .addSelect('item.productId', 'productId')
        .addSelect('item.quantity', 'quantity')
        .addSelect('item.unitSalePrice', 'unitSalePrice')
        .addSelect('item.unitCost', 'unitCost')
        .getMany();

      // Group by date
      const ordersByDate = new Map<string, any[]>();
      for (const order of orders) {
        const dateKey = order.createdAt.toISOString().split('T')[0];
        if (!ordersByDate.has(dateKey)) {
          ordersByDate.set(dateKey, []);
        }
        ordersByDate.get(dateKey)!.push(order);
      }

      // Calculate daily metrics
      const dailyData = [];
      const dateLabels = [];

      // Generate all dates in range
      const startDate = new Date(from);
      const endDate = new Date(to);
      let currentDate = new Date(startDate);

      while (currentDate <= endDate) {
        const dateKey = currentDate.toISOString().split('T')[0];
        dateLabels.push(dateKey);

        const dayOrders = ordersByDate.get(dateKey) || [];
        const dayExpenses = adExpenses.filter((e) => e.date === dateKey);

        let daySpend = 0;
        for (const exp of dayExpenses) {
          daySpend += this.financeService.toCents(exp.amount);
        }

        let dayProductSales = 0;
        let dayProductCost = 0;
        let dayDeliveryCost = 0;
        let deliveredCount = dayOrders.length;

        for (const order of dayOrders) {
          for (const item of order.items) {
            dayProductSales += this.financeService.toCents(item.unitSalePrice) * item.quantity;
            dayProductCost += this.financeService.toCents(item.unitCost) * item.quantity;
          }
          dayDeliveryCost += this.financeService.toCents(order.deliveryCost);
        }

        dailyData.push({
          date: dateKey,
          spend: daySpend,
          deliveredOrders: deliveredCount,
          productSales: dayProductSales,
          productCost: dayProductCost,
          deliveryCost: dayDeliveryCost,
          productProfit: dayProductSales - dayProductCost - dayDeliveryCost,
          costPerOrder: deliveredCount > 0 ? daySpend / deliveredCount : 0,
          profitPerOrder: deliveredCount > 0
            ? (dayProductSales - dayProductCost - dayDeliveryCost) / deliveredCount
            : 0,
        });

        currentDate = new Date(currentDate.getTime() + 24 * 60 * 60 * 1000);
      }

      await queryRunner.release();

      return {
        adId,
        period: { from, to },
        totalSpend: this.financeService.fromCents(totalSpend),
        dailyData,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      await queryRunner.release();
      throw error;
    }
  }
}
