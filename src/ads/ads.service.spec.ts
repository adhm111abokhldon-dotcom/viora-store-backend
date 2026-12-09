import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import { Ad } from './entities/ad.entity.js';
import { WindsorAdDailySpend } from './entities/windsor-ad-daily-spend.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { Order } from '../orders/entities/order.entity.js';
import { FinanceService } from '../finance/finance.service.js';
import { AdsService } from './ads.service.js';

describe('AdsService', () => {
  let service: AdsService;
  let orderQuery: {
    groupBy: ReturnType<typeof vi.fn>;
    addGroupBy: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    orderQuery = {
      groupBy: vi.fn().mockReturnThis(),
      addGroupBy: vi.fn().mockReturnThis(),
    };
    const rawRows = [
      {
        adId: '1',
        orderId: '8',
        productSales: '20.00',
        deliveryCharged: '2.00',
        deliveryCost: '4.00',
        productCosts: '5.00',
      },
    ];
    const dataSource = {
      getRepository: vi.fn(
        (
          entity:
            | typeof Ad
            | typeof Order
            | typeof AdvertisingExpense
            | typeof WindsorAdDailySpend,
        ) => {
        if (entity === Order) {
          return {
            createQueryBuilder: () => ({
              innerJoin: vi.fn().mockReturnThis(),
              select: vi.fn().mockReturnThis(),
              addSelect: vi.fn().mockReturnThis(),
              where: vi.fn().mockReturnThis(),
              andWhere: vi.fn().mockReturnThis(),
              groupBy: orderQuery.groupBy,
              addGroupBy: orderQuery.addGroupBy,
              getRawMany: vi.fn().mockResolvedValue(rawRows),
            }),
          };
        }

        if (entity === Ad) {
          return {
            find: vi.fn().mockResolvedValue([
              {
                id: 1,
                totalSpend: '999.00',
              },
            ]),
          };
        }
        return {
          createQueryBuilder: () => ({
            select: vi.fn().mockReturnThis(),
            addSelect: vi.fn().mockReturnThis(),
            groupBy: vi.fn().mockReturnThis(),
            getRawMany: vi.fn().mockResolvedValue([
              {
                adId: '1',
                amount: entity === AdvertisingExpense ? '1.00' : '3.00',
              },
            ]),
          }),
        };
        },
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdsService,
        FinanceService,
        { provide: DataSource, useValue: dataSource },
        { provide: ConfigService, useValue: {} },
      ],
    }).compile();

    service = module.get<AdsService>(AdsService);
  });

  describe('Windsor daily spend sync', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('requests daily spend and upserts separate dated records', async () => {
      const adRepository = {
        upsert: vi.fn().mockResolvedValue(undefined),
        find: vi.fn().mockResolvedValue([
          { id: 1, externalAdId: 'ad-1' },
        ]),
      };
      const dailySpendRepository = {
        upsert: vi.fn().mockResolvedValue(undefined),
      };
      const transactionManager = {
        getRepository: vi.fn((entity: typeof Ad | typeof WindsorAdDailySpend) =>
          entity === Ad ? adRepository : dailySpendRepository,
        ),
      };
      const dataSource = {
        transaction: vi.fn(
          async (callback: (manager: typeof transactionManager) => unknown) =>
            callback(transactionManager),
        ),
      };
      const configService = {
        get: vi.fn((key: string) => {
          const values: Record<string, string> = {
            WINDSOR_API_KEY: 'test-key',
            WINDSOR_FACEBOOK_ACCOUNT_ID: 'account-1',
            WINDSOR_SYNC_START_DATE: '2026-12-01',
          };
          return values[key];
        }),
      };
      const module = await Test.createTestingModule({
        providers: [
          AdsService,
          FinanceService,
          { provide: DataSource, useValue: dataSource },
          { provide: ConfigService, useValue: configService },
        ],
      }).compile();
      const service = module.get(AdsService);
      vi.spyOn(service, 'findAll').mockResolvedValue([]);

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          {
            ad_id: 'ad-1',
            ad_name: 'Ad One',
            date: '2026-12-06',
            spend: '4.25',
            account_currency: 'USD',
            status: 'ACTIVE',
            effective_status: 'ACTIVE',
          },
          {
            ad_id: 'ad-1',
            ad_name: 'Ad One',
            date: '2026-12-07',
            spend: '5.75',
            account_currency: 'USD',
            status: 'ACTIVE',
            effective_status: 'ACTIVE',
          },
        ],
      });
      vi.stubGlobal('fetch', fetchMock);

      await service.syncFromWindsor();

      const requestUrl = new URL(fetchMock.mock.calls[0][0] as URL);
      expect(requestUrl.searchParams.get('fields')).toContain('date');
      expect(adRepository.upsert).toHaveBeenCalledWith(
        [expect.objectContaining({ externalAdId: 'ad-1', totalSpend: '10.00' })],
        ['externalAdId'],
      );
      expect(dailySpendRepository.upsert).toHaveBeenCalledWith(
        [
          { adId: 1, date: '2026-12-06', amount: '4.25' },
          { adId: 1, date: '2026-12-07', amount: '5.75' },
        ],
        ['adId', 'date'],
      );
    });
  });

  it('groups delivery fields for PostgreSQL and reconciles order profit', async () => {
    const [ad] = await service.findAll();

    expect(orderQuery.groupBy).toHaveBeenCalledWith('a.id');
    expect(orderQuery.addGroupBy).toHaveBeenCalledWith('o.id');
    expect(orderQuery.addGroupBy).toHaveBeenCalledWith('o.deliveryCharged');
    expect(orderQuery.addGroupBy).toHaveBeenCalledWith('o.deliveryCost');
    expect(ad).toMatchObject({
      deliveredOrdersCount: 1,
      ordersProfit: '13.00',
      totalSpend: '4.00',
      manualAdvertisingSpend: '1.00',
      windsorAdvertisingSpend: '3.00',
      netProfit: '9.00',
    });
  });
});
