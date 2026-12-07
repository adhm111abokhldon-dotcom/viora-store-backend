import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { Ad } from '../ads/entities/ad.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { resolveDateRange } from '../common/date-range.js';
import { FinanceService } from '../finance/finance.service.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';
import { ReportsService } from './reports.service.js';

class QueryBuilderMock {
  constructor(private readonly rows: unknown[]) {}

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

  beforeEach(async () => {
    const orders = [
      new QueryBuilderMock([
        { status: OrderStatus.DELIVERED, count: '1' },
      ]),
      new QueryBuilderMock([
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
      ]),
    ];
    const expenses = new QueryBuilderMock([
      {
        adId: 7,
        date: '2025-03-10',
        amount: '10.00',
      },
    ]);
    const dataSource = {
      getRepository: vi.fn((entity: typeof Order | typeof AdvertisingExpense | typeof Ad) => {
        if (entity === Order) {
          return {
            createQueryBuilder: () => {
              const query = orders.shift();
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
        return { find: vi.fn().mockResolvedValue([]) };
      }),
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
      resolveDateRange('custom', '2025-03-10', '2025-03-10'),
    );

    expect(result.summary).toMatchObject({
      deliveredOrders: 1,
      productRevenue: '20.00',
      productCost: '5.00',
      actualDeliveryCost: '4.00',
      deliveryCharged: '2.00',
      profitBeforeAdvertising: '13.00',
      advertisingSpend: '10.00',
      allocatedAdvertisingSpend: '10.00',
      unallocatedAdvertisingSpend: '0.00',
      netProfitAfterAdvertising: '3.00',
    });
  });
});
