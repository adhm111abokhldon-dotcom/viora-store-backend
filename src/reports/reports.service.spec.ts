import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { Ad } from '../ads/entities/ad.entity.js';
import { WindsorAdDailySpend } from '../ads/entities/windsor-ad-daily-spend.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { resolveDateRange } from '../common/date-range.js';
import { FinanceService } from '../finance/finance.service.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';
import { ReportsService } from './reports.service.js';

class QueryBuilderMock {
  constructor(readonly rows: unknown[]) {}

  leftJoin = vi.fn().mockReturnThis();
  where = vi.fn().mockReturnThis();
  select = vi.fn().mockReturnThis();
  addSelect = vi.fn().mockReturnThis();
  orderBy = vi.fn().mockReturnThis();
  addOrderBy = vi.fn().mockReturnThis();
  groupBy = vi.fn().mockReturnThis();
  andWhere = vi.fn().mockReturnThis();
  getRawMany = vi.fn(async () => this.rows);
  getMany = vi.fn(async () => this.rows);
}

describe('ReportsService', () => {
  let service: ReportsService;
  let createdAtQuery: QueryBuilderMock;
  let realizedAtQuery: QueryBuilderMock;
  let windsorSpendQuery: QueryBuilderMock;

  beforeEach(async () => {
    createdAtQuery = new QueryBuilderMock([]);
    realizedAtQuery = new QueryBuilderMock([
      {
        orderId: '4',
        createdAt: new Date('2025-03-09T12:00:00.000Z'),
        realizedAt: new Date('2025-03-10T12:00:00.000Z'),
        status: OrderStatus.DELIVERED,
        deliveryCost: '4.00',
        deliveryCharged: '2.00',
        adId: '7',
        itemId: '9',
        productId: '10',
        productName: 'Historical product name',
        quantity: '1',
        unitSalePrice: '20.00',
        unitCost: '5.00',
      },
      {
        orderId: '5',
        createdAt: new Date('2025-03-10T12:00:00.000Z'),
        realizedAt: new Date('2025-03-11T12:00:00.000Z'),
        status: OrderStatus.DELIVERED,
        deliveryCost: '5.00',
        deliveryCharged: '3.00',
        adId: '7',
        itemId: '10',
        productId: '20',
        productName: 'Second product snapshot',
        quantity: '1',
        unitSalePrice: '30.00',
        unitCost: '10.00',
      },
    ]);
    const expenses = new QueryBuilderMock([
      {
        adId: 7,
        date: '2025-03-10',
        amount: '10.00',
      },
    ]);
    windsorSpendQuery = new QueryBuilderMock([
      {
        adId: 7,
        date: '2025-03-11',
        amount: '20.00',
      },
    ]);
    const orderQueries = [
      createdAtQuery,
      realizedAtQuery,
      new QueryBuilderMock(realizedAtQuery['rows']),
    ];
    let orderQueryIndex = 0;
    const dataSource = {
      getRepository: vi.fn(
        (
          entity:
            | typeof Order
            | typeof AdvertisingExpense
            | typeof Ad
            | typeof WindsorAdDailySpend,
        ) => {
        if (entity === Order) {
          return {
            createQueryBuilder: () => {
              const query = orderQueries[orderQueryIndex];
              orderQueryIndex += 1;
              if (!query) {
                throw new Error('Unexpected order query');
              }
              return query;
            },
          };
        }
        if (entity === AdvertisingExpense) {
          return { createQueryBuilder: () => expenses };
        }
        if (entity === WindsorAdDailySpend) {
          return { createQueryBuilder: () => windsorSpendQuery };
        }
        return { find: vi.fn().mockResolvedValue([]) };
        },
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportsService,
        FinanceService,
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = module.get<ReportsService>(ReportsService);
  });

  it('reconciles delivered-order profit with dated ad spend', async () => {
    const result = await service.getSummary(
      resolveDateRange('custom', '2025-03-10', '2025-03-11'),
    );

    expect(result.summary).toMatchObject({
      deliveredOrders: 0,
      productRevenue: '50.00',
      productCost: '15.00',
      actualDeliveryCost: '9.00',
      deliveryCharged: '5.00',
      profitBeforeAdvertising: '31.00',
      advertisingSpend: '30.00',
      manualAdvertisingSpend: '10.00',
      windsorAdvertisingSpend: '20.00',
      allocatedAdvertisingSpend: '30.00',
      unallocatedAdvertisingSpend: '0.00',
      netProfitAfterAdvertising: '1.00',
    });
    expect(result.dateBasis).toEqual({
      funnel: 'createdAt',
      realizedFinancials: 'deliveredAt, falling back to confirmedAt',
      advertisingSpend:
        'manual expense dates and Windsor source date dimension',
      undatedDeliveredOrders:
        'excluded when both realized timestamps are null',
    });
    expect(createdAtQuery.andWhere.mock.calls).toContainEqual([
      'order.createdAt >= :rangeStart',
      { rangeStart: new Date('2025-03-09T22:00:00.000Z') },
    ]);
    expect(realizedAtQuery.andWhere.mock.calls).toContainEqual([
      'COALESCE(order.deliveredAt, order.confirmedAt) >= :rangeStart',
      { rangeStart: new Date('2025-03-09T22:00:00.000Z') },
    ]);
    expect(realizedAtQuery.andWhere.mock.calls).toContainEqual([
      'COALESCE(order.deliveredAt, order.confirmedAt) < :rangeEnd',
      { rangeEnd: new Date('2025-03-11T22:00:00.000Z') },
    ]);
    expect(windsorSpendQuery.andWhere.mock.calls).toContainEqual([
      'spend.date >= :fromDate',
      { fromDate: '2025-03-10' },
    ]);
    expect(windsorSpendQuery.andWhere.mock.calls).toContainEqual([
      'spend.date <= :toDate',
      { toDate: '2025-03-11' },
    ]);

    const productPerformance = await service.getProductPerformance(
      resolveDateRange('custom', '2025-03-10', '2025-03-11'),
      10,
    );
    expect(productPerformance.byRevenue.map((product) => [
      product.productId,
      product.allocatedAdvertisingSpend,
    ])).toEqual([
      [20, '20.00'],
      [10, '10.00'],
    ]);
  });
});
