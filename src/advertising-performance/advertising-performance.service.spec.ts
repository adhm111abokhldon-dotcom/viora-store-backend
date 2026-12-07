import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { Ad } from '../ads/entities/ad.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { resolveDateRange } from '../common/date-range.js';
import { FinanceService } from '../finance/finance.service.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';
import { AdvertisingPerformanceService } from './advertising-performance.service.js';

class QueryBuilderMock {
  constructor(private readonly rows: unknown[]) {}

  leftJoinAndSelect = vi.fn().mockReturnThis();
  leftJoin = vi.fn().mockReturnThis();
  innerJoin = vi.fn().mockReturnThis();
  where = vi.fn().mockReturnThis();
  select = vi.fn().mockReturnThis();
  addSelect = vi.fn().mockReturnThis();
  orderBy = vi.fn().mockReturnThis();
  addOrderBy = vi.fn().mockReturnThis();
  groupBy = vi.fn().mockReturnThis();
  andWhere = vi.fn().mockReturnThis();
  skip = vi.fn().mockReturnThis();
  take = vi.fn().mockReturnThis();
  getMany = vi.fn(async () => this.rows);
  getRawMany = vi.fn(async () => [
    { status: OrderStatus.DELIVERED, count: '1' },
  ]);
  getManyAndCount = vi.fn(async () => [this.rows, this.rows.length]);
}

describe('AdvertisingPerformanceService', () => {
  let service: AdvertisingPerformanceService;
  let orderQuery: QueryBuilderMock;
  let expenseQuery: QueryBuilderMock;

  beforeEach(async () => {
    orderQuery = new QueryBuilderMock([
      {
        id: 1,
        createdAt: new Date('2025-03-10T12:00:00.000Z'),
        deliveryCost: '4.00',
        deliveryCharged: '2.00',
        items: [
          {
            id: 1,
            productId: 10,
            quantity: 1,
            unitCost: '5.00',
            unitSalePrice: '20.00',
          },
        ],
      },
    ]);
    expenseQuery = new QueryBuilderMock([
      { date: '2025-03-10', amount: '10.00' },
    ]);

    const dataSource = {
      getRepository: vi.fn(
        (entity: typeof Order | typeof AdvertisingExpense | typeof Ad) => {
          if (entity === Order) {
            return { createQueryBuilder: () => orderQuery };
          }
          if (entity === AdvertisingExpense) {
            return { createQueryBuilder: () => expenseQuery };
          }
          return {
            findOneBy: vi.fn().mockResolvedValue({
              id: 7,
              totalSpend: '0.00',
            }),
          };
        },
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdvertisingPerformanceService,
        FinanceService,
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    service = module.get<AdvertisingPerformanceService>(
      AdvertisingPerformanceService,
    );
  });

  it('calculates daily and summary profit with ad spend in cents', async () => {
    const result = await service.getDailyPerformance(
      7,
      resolveDateRange('custom', '2025-03-10', '2025-03-10'),
    );

    expect(result.dailyData[0]).toMatchObject({
      date: '2025-03-10',
      datedAdvertisingSpend: '10.00',
      deliveredOrders: 1,
      productRevenue: '20.00',
      productCost: '5.00',
      deliveryCost: '4.00',
      deliveryCharged: '2.00',
      profitBeforeAdvertising: '13.00',
      netProfitAfterAdvertising: '3.00',
    });
    expect(result.summary.netProfitAfterAdvertising).toBe('3.00');
    expect(orderQuery.andWhere.mock.calls).toEqual(
      expect.arrayContaining([
        [
          'order.createdAt >= :rangeStart',
          { rangeStart: new Date('2025-03-09T22:00:00.000Z') },
        ],
        [
          'order.createdAt < :rangeEnd',
          { rangeEnd: new Date('2025-03-10T22:00:00.000Z') },
        ],
      ]),
    );
  });

  it('uses shared date validation for reversed ranges', () => {
    expect(() =>
      resolveDateRange('custom', '2025-03-11', '2025-03-10'),
    ).toThrow(BadRequestException);
  });
});
