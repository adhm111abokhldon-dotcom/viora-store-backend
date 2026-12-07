import {
  Injectable,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { Order } from '../orders/entities/order.entity.js';
import { Ad } from '../ads/entities/ad.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { FinanceService } from '../finance/finance.service.js';

@Injectable()
export class AdvertisingPerformanceService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly financeService: FinanceService,
  ) {}

  async getDailyPerformance(
    adId: number,
    from: string,
    to: string,
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // Get all delivered orders for this ad in the date range, with items and product info
      const orders = await this.dataSource.getRepository(Order).createQueryBuilder('order')
        .innerJoin('order.ad', 'ad', 'ad.id = :adId', { adId })
        .innerJoin('order.items', 'item')
        .innerJoin('item.product', 'product')
        .where('order.status = :status', { status: 'delivered' })
        .andWhere('order.createdAt >= :from', { from })
        .andWhere('order.createdAt <= :to', { to })
        .select(['order.id', 'order.orderNumber', 'order.createdAt', 'order.deliveryCost', 'order.deliveryCharged', 'order.totalAmount'])
        .addSelect('item.productId', 'productId')
        .addSelect('item.unitSalePrice', 'unitSalePrice')
        .addSelect('item.quantity', 'quantity')
        .addSelect('item.unitCost', 'unitCost')
        .orderBy('order.createdAt', 'ASC')
        .getMany();

      // Group orders by date
      const ordersByDate = new Map<string, Order[]>();
      for (const order of orders) {
        const dateKey = order.createdAt.toISOString().split('T')[0];
        if (!ordersByDate.has(dateKey)) {
          ordersByDate.set(dateKey, []);
        }
        ordersByDate.get(dateKey)!.push(order);
      }

      // Get all dated ad expenses for this ad in the range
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

      let totalAdSpendCents = 0;
      for (const expense of adExpenses) {
        totalAdSpendCents += this.financeService.toCents(expense.amount);
      }

      // Build daily breakdown
      const dailyData = new Map<string, {
        spendCents: number;
        deliveredOrders: number;
        productSalesCents: number;
        productCostCents: number;
        deliveryCostCents: number;
        productProfitCents: number;
        allocatedAdSpendCents: number;
        netProfitCents: number;
      }>();

      // Process each day that has data or expenses
      const allDatesSet = new Set([
        ...ordersByDate.keys(),
        ...adExpenses.map((e) => e.date),
      ]);

      for (const dateKey of allDatesSet) {
        const dayOrders = ordersByDate.get(dateKey) || [];
        const dayExpenses = adExpenses.filter((e) => e.date === dateKey);

        let daySpendCents = 0;
        for (const expense of dayExpenses) {
          daySpendCents += this.financeService.toCents(expense.amount);
        }

        // Get distinct products in delivered orders today
        const productIdsInOrders = new Set<number>();
        const orderProductMap = new Map<number, { productId: number; quantity: number; unitSalePriceCents: number; unitCostCents: number }>();

        for (const order of dayOrders) {
          for (const item of order.items) {
            productIdsInOrders.add(item.productId);
            if (!orderProductMap.has(order.id)) {
              orderProductMap.set(order.id, {
                productId: item.productId,
                quantity: item.quantity,
                unitSalePriceCents: this.financeService.toCents(item.unitSalePrice),
                unitCostCents: this.financeService.toCents(item.unitCost),
              });
            }
          }
        }

        const distinctProductCount = productIdsInOrders.size;

        // Equal allocation across delivered orders containing each product
        const productToOrders = new Map<number, number[]>();
        for (const [orderId, productInfo] of orderProductMap) {
          productToOrders.set(productInfo.productId, [
            ...(productToOrders.get(productInfo.productId) || []),
            orderId,
          ]);
        }

        const orderAllocationCents = new Map<number, number>();

        if (distinctProductCount > 0 && daySpendCents > 0) {
          const perProductAllocation = this.financeService.allocateEvenly(daySpendCents, distinctProductCount);

          const productList = Array.from(productIdsInOrders);
          for (let pi = 0; pi < productList.length; pi++) {
            const pid = productList[pi];
            const orderIds = productToOrders.get(pid) || [];

            if (orderIds.length === 0) continue;

            const perOrderShares = this.financeService.allocateEvenly(perProductAllocation[pi], orderIds.length);

            for (let oi = 0; oi < orderIds.length; oi++) {
              const orderId = orderIds[oi];
              const current = orderAllocationCents.get(orderId) ?? 0;
              orderAllocationCents.set(orderId, current + perOrderShares[oi]);
            }
          }
        }

        // Calculate order financials
        let dayProductSalesCents = 0;
        let dayProductCostCents = 0;
        let dayDeliveryCostCents = 0;
        for (const order of dayOrders) {
          const productInfo = orderProductMap.get(order.id);
          if (!productInfo) continue;

          const productSales = productInfo.unitSalePriceCents * productInfo.quantity;
          const productCost = productInfo.unitCostCents * productInfo.quantity;
          dayProductSalesCents += productSales;
          dayProductCostCents += productCost;
          dayDeliveryCostCents += this.financeService.toCents(order.deliveryCost);

        }

        // Calculate product profit (before ads)
        const dayProductProfitCents = dayProductSalesCents - dayProductCostCents - dayDeliveryCostCents;

        // Calculate net profit after ad allocation
        const allocatedTotalCents = Array.from(orderAllocationCents.values()).reduce((sum, val) => sum + val, 0);
        const netProfitCents = dayProductProfitCents - allocatedTotalCents;

        dailyData.set(dateKey, {
          spendCents: daySpendCents,
          deliveredOrders: dayOrders.length,
          productSalesCents: dayProductSalesCents,
          productCostCents: dayProductCostCents,
          deliveryCostCents: dayDeliveryCostCents,
          productProfitCents: dayProductProfitCents,
          allocatedAdSpendCents: allocatedTotalCents,
          netProfitCents,
        });
      }

      await queryRunner.release();

      // Collect all dates and format response
      const allDates = Array.from(allDatesSet).sort();

      const result = allDates.map((dateKey) => {
        const data = dailyData.get(dateKey) || {
          spendCents: 0,
          deliveredOrders: 0,
          productSalesCents: 0,
          productCostCents: 0,
          deliveryCostCents: 0,
          productProfitCents: 0,
          allocatedAdSpendCents: 0,
          netProfitCents: 0,
        };

        return {
          date: dateKey,
          spend: this.financeService.fromCents(data.spendCents),
          deliveredOrders: data.deliveredOrders,
          productSales: this.financeService.fromCents(data.productSalesCents),
          productCost: this.financeService.fromCents(data.productCostCents),
          deliveryCost: this.financeService.fromCents(data.deliveryCostCents),
          productProfit: this.financeService.fromCents(data.productProfitCents),
          netProfit: this.financeService.fromCents(data.netProfitCents),
          allocatedAdSpend: this.financeService.fromCents(data.allocatedAdSpendCents),
          unallocatedSpend: this.financeService.fromCents(data.spendCents - data.allocatedAdSpendCents),
        };
      });

      return {
        adId,
        period: { from, to },
        dailyData: result,
        summary: {
          totalDays: result.length,
          totalSpend: this.financeService.fromCents(totalAdSpendCents),
          totalDeliveredOrders: result.reduce((sum, d) => sum + d.deliveredOrders, 0),
          totalProductSales: this.financeService.fromCents(result.reduce((sum, d) => sum + this.financeService.toCents(d.productSales ?? '0'), 0)),
          totalProductCost: this.financeService.fromCents(result.reduce((sum, d) => sum + this.financeService.toCents(d.productCost ?? '0'), 0)),
          totalNetProfit: this.financeService.fromCents(result.reduce((sum, d) => sum + this.financeService.toCents(d.netProfit ?? '0'), 0)),
        },
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      await queryRunner.release();
      throw error;
    }
  }

  async getAllAdsPerformance(
    from: string,
    to: string,
  ) {
    const ads = await this.dataSource.getRepository(Ad).find();
    const results = await Promise.all(ads.map((ad) => this.getDailyPerformance(ad.id, from, to)));
    return results;
  }
}
