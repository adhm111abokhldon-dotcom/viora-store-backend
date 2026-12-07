import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { FinanceService } from '../finance/finance.service.js';
import { Order } from '../orders/entities/order.entity.js';
import { AdvertisingPerformanceService } from './advertising-performance.service.js';

class QueryBuilderMock {
  constructor(private readonly rows: unknown[]) {}

  leftJoinAndSelect = vi.fn().mockReturnThis();
  innerJoin = vi.fn().mockReturnThis();
  where = vi.fn().mockReturnThis();
  select = vi.fn().mockReturnThis();
  orderBy = vi.fn().mockReturnThis();
  andWhere = vi.fn().mockReturnThis();
  getMany = vi.fn(async () => this.rows);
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
      getRepository: vi.fn((entity: typeof Order | typeof AdvertisingExpense) =>
        entity === Order
          ? { createQueryBuilder: () => orderQuery }
          : { createQueryBuilder: () => expenseQuery },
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
      '2025-03-10',
      '2025-03-10',
    );

    expect(result.dailyData).toEqual([
      {
        date: '2025-03-10',
        spend: '10.00',
        deliveredOrders: 1,
        productSales: '20.00',
        productCost: '5.00',
        deliveryCost: '4.00',
        deliveryCharged: '2.00',
        netProfit: '3.00',
        allocatedAdSpend: '10.00',
        unallocatedSpend: '0.00',
      },
    ]);
    expect(result.summary.totalNetProfit).toBe('3.00');
    expect(orderQuery.andWhere).toHaveBeenNthCalledWith(
      1,
      'order.createdAt >= :from',
      { from: new Date('2025-03-09T22:00:00.000Z') },
    );
    expect(orderQuery.andWhere).toHaveBeenNthCalledWith(
      2,
      'order.createdAt < :to',
      { to: new Date('2025-03-10T22:00:00.000Z') },
    );
  });

  it('rejects reversed date ranges', async () => {
    await expect(
      service.getDailyPerformance(7, '2025-03-11', '2025-03-10'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
