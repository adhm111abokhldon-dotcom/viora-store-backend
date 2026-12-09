import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { Ad } from '../ads/entities/ad.entity.js';
import { WindsorAdDailySpend } from '../ads/entities/windsor-ad-daily-spend.entity.js';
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
    { status: OrderStatus.DELIVERED, count: '2' },
  ]);
  getManyAndCount = vi.fn(async () => [this.rows, this.rows.length]);
}

describe('AdvertisingPerformanceService', () => {
  let service: AdvertisingPerformanceService;
  let orderQuery: QueryBuilderMock;
  let windsorSpendQuery: QueryBuilderMock;

  beforeEach(async () => {
    orderQuery = new QueryBuilderMock([
      {
        id: 1,
        orderId: 'ORD-1',
        orderNumber: 'ORD-1',
        status: OrderStatus.DELIVERED,
        createdAt: new Date('2025-03-10T12:00:00.000Z'),
        deliveredAt: new Date('2025-03-12T12:00:00.000Z'),
        confirmedAt: null,
        deliveryCost: '4.00',
        deliveryCharged: '2.00',
        items: [
          {
            id: 1,
            productId: 10,
            productName: 'Product 10',
            quantity: 1,
            unitCost: '5.00',
            unitSalePrice: '20.00',
          },
        ],
      },
      {
        id: 2,
        orderId: 'ORD-2',
        orderNumber: 'ORD-2',
        status: OrderStatus.DELIVERED,
        createdAt: new Date('2025-03-11T12:00:00.000Z'),
        deliveredAt: new Date('2025-03-12T12:00:00.000Z'),
        confirmedAt: null,
        deliveryCost: '5.00',
        deliveryCharged: '3.00',
        items: [
          {
            id: 2,
            productId: 20,
            productName: 'Product 20',
            quantity: 1,
            unitCost: '10.00',
            unitSalePrice: '30.00',
          },
        ],
      },
    ]);
    windsorSpendQuery = new QueryBuilderMock([
      { adId: 7, date: '2025-03-10', amount: '20.00' },
    ]);

    const dataSource = {
      getRepository: vi.fn(
        (
          entity:
            | typeof Order
            | typeof Ad
            | typeof WindsorAdDailySpend,
        ) => {
          if (entity === Order) {
            return { createQueryBuilder: () => orderQuery };
          }
          if (entity === WindsorAdDailySpend) {
            return { createQueryBuilder: () => windsorSpendQuery };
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

  it('allocates period spend across createdAt-eligible delivered orders', async () => {
    const result = await service.getDailyPerformance(
      7,
      resolveDateRange('custom', '2025-03-10', '2025-03-11'),
    );

    expect(result.dailyData[0]).toMatchObject({
      date: '2025-03-10',
      windsorAdvertisingSpend: '20.00',
      advertisingSpend: '20.00',
      deliveredOrders: 1,
      productRevenue: '20.00',
      productCost: '5.00',
      deliveryCost: '4.00',
      deliveryCharged: '2.00',
      profitBeforeAdvertising: '13.00',
      netProfitAfterAdvertising: '-7.00',
    });
    expect(result.dailyData[1]).toMatchObject({
      date: '2025-03-11',
      windsorAdvertisingSpend: '0.00',
      advertisingSpend: '0.00',
      deliveredOrders: 1,
      productRevenue: '30.00',
      profitBeforeAdvertising: '18.00',
      netProfitAfterAdvertising: '18.00',
    });
    expect(result.summary.netProfitAfterAdvertising).toBe('11.00');
    expect(result.summary.advertisingSpend).toBe('20.00');
    expect(result.summary.allocatedAdvertisingSpend).toBe('20.00');
    expect(result.summary.unallocatedAdvertisingSpend).toBe('0.00');
    expect(
      Number(result.summary.advertisingSpend),
    ).toBe(
      Number(result.summary.allocatedAdvertisingSpend) +
        Number(result.summary.unallocatedAdvertisingSpend),
    );
    expect(result.products.map((product) => [
      product.productId,
      product.allocatedAdvertisingSpend,
    ])).toEqual([
      [10, '10.00'],
      [20, '10.00'],
    ]);
    expect(result.linkedOrders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          creationDate: new Date('2025-03-10T12:00:00.000Z'),
          deliveryDate: new Date('2025-03-12T12:00:00.000Z'),
          allocatedAdvertisingSpend: '10.00',
        }),
        expect.objectContaining({
          creationDate: new Date('2025-03-11T12:00:00.000Z'),
          deliveryDate: new Date('2025-03-12T12:00:00.000Z'),
          allocatedAdvertisingSpend: '10.00',
        }),
      ]),
    );
    expect(orderQuery.andWhere.mock.calls).toEqual(
      expect.arrayContaining([
        [
          'order.createdAt >= :rangeStart',
          { rangeStart: new Date('2025-03-09T22:00:00.000Z') },
        ],
        [
          'order.createdAt < :rangeEnd',
          { rangeEnd: new Date('2025-03-11T22:00:00.000Z') },
        ],
      ]),
    );
    expect(
      orderQuery.andWhere.mock.calls.every(
        ([condition]) => !String(condition).includes('deliveredAt'),
      ),
    ).toBe(true);
    expect(windsorSpendQuery.andWhere.mock.calls).toEqual(
      expect.arrayContaining([
        ['spend.date >= :fromDate', { fromDate: '2025-03-10' }],
        ['spend.date <= :toDate', { toDate: '2025-03-11' }],
      ]),
    );
  });

  it('uses shared date validation for reversed ranges', () => {
    expect(() =>
      resolveDateRange('custom', '2025-03-11', '2025-03-10'),
    ).toThrow(BadRequestException);
  });
});
