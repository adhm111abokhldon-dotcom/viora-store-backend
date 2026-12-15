import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { WindsorAdDailySpend } from '../ads/entities/windsor-ad-daily-spend.entity.js';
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
  getRawOne = vi.fn(async () => this.rows[0]);
  getMany = vi.fn(async () => this.rows);
}

describe('ReportsService', () => {
  let service: ReportsService;
  let statusQuery: QueryBuilderMock;
  let deliveredOrdersQuery: QueryBuilderMock;
  let windsorSpendQuery: QueryBuilderMock;
  let collectionsQuery: QueryBuilderMock;

  beforeEach(async () => {
    statusQuery = new QueryBuilderMock([
      { status: OrderStatus.DELIVERED, count: '1' },
      { status: OrderStatus.PENDING, count: '1' },
      { status: OrderStatus.CANCELLED, count: '1' },
    ]);
    deliveredOrdersQuery = new QueryBuilderMock([
      {
        orderId: '4',
        createdAt: new Date('2025-03-10T12:00:00.000Z'),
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
    ]);
    windsorSpendQuery = new QueryBuilderMock([
      { adId: 7, date: '2025-03-11', amount: '20.00' },
      { adId: 99, date: '2025-03-11', amount: '5.00' },
    ]);
    collectionsQuery = new QueryBuilderMock([{ count: '1', amount: '22.00' }]);
    const orderQueries = [statusQuery, deliveredOrdersQuery, collectionsQuery];
    let orderQueryIndex = 0;
    const dataSource = {
      getRepository: vi.fn(
        (entity: typeof Order | typeof WindsorAdDailySpend) => {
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
          if (entity === WindsorAdDailySpend) {
            return { createQueryBuilder: () => windsorSpendQuery };
          }
          throw new Error(`Unexpected repository: ${entity.name}`);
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

  it('uses createdAt for cohorts and delivered financials and allocates period Windsor spend once', async () => {
    const range = resolveDateRange('custom', '2025-03-10', '2025-03-11');
    const result = await service.getSummary(range);

    expect(result.summary).toMatchObject({
      totalOrders: 3,
      deliveredOrders: 1,
      pendingOrders: 1,
      cancelledOrders: 1,
      productRevenue: '20.00',
      productCost: '5.00',
      actualDeliveryCost: '4.00',
      deliveryCharged: '2.00',
      profitBeforeAdvertising: '13.00',
      advertisingSpend: '25.00',
      allocatedAdvertisingSpend: '20.00',
      unallocatedAdvertisingSpend: '5.00',
      netProfitAfterAdvertising: '-12.00',
    });
    expect(result.dateBasis).toBe('createdAt');
    expect(result.orderStatusDateBasis).toBe('createdAt');
    expect(result.summary.grossUnreceivedAmount).toBe('22.00');
    expect(statusQuery.andWhere.mock.calls).toEqual(
      expect.arrayContaining([
        ['order.createdAt >= :rangeStart', { rangeStart: range.fromInclusive }],
        ['order.createdAt < :rangeEnd', { rangeEnd: range.toExclusive }],
      ]),
    );
    expect(deliveredOrdersQuery.andWhere.mock.calls).toEqual(
      expect.arrayContaining([
        ['order.createdAt >= :rangeStart', { rangeStart: range.fromInclusive }],
        ['order.createdAt < :rangeEnd', { rangeEnd: range.toExclusive }],
      ]),
    );
  });

  it('keeps an unavailable collection amount distinct from zero', async () => {
    collectionsQuery.getRawOne.mockResolvedValue({ count: '1', amount: null });
    const { summary } = await service.getSummary(resolveDateRange('max'));
    expect(summary.grossUnreceivedAmount).toBeNull();
  });

  it('reports all Windsor spend as unallocated when there are no eligible orders', async () => {
    collectionsQuery.getRawOne.mockResolvedValue({ count: '0', amount: '0' });
    deliveredOrdersQuery.getRawMany.mockResolvedValue([]);
    statusQuery.getRawMany.mockResolvedValue([
      { status: OrderStatus.PENDING, count: '1' },
      { status: OrderStatus.CANCELLED, count: '1' },
    ]);

    const result = await service.getSummary(
      resolveDateRange('custom', '2025-03-10', '2025-03-11'),
    );

    expect(result.summary).toMatchObject({
      advertisingSpend: '25.00',
      allocatedAdvertisingSpend: '0.00',
      unallocatedAdvertisingSpend: '25.00',
      deliveredOrders: 0,
      grossUnreceivedAmount: '0.00',
    });
    expect(Number(result.summary.advertisingSpend)).toBe(
      Number(result.summary.allocatedAdvertisingSpend) +
        Number(result.summary.unallocatedAdvertisingSpend),
    );
  });
});
