import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import { Ad } from './entities/ad.entity.js';
import { WindsorAdDailySpend } from './entities/windsor-ad-daily-spend.entity.js';
import { Order } from '../orders/entities/order.entity.js';
import { FinanceService } from '../finance/finance.service.js';
import { AdsService } from './ads.service.js';

describe('AdsService', () => {
  let service: AdsService;
  let orderQuery: {
    groupBy: ReturnType<typeof vi.fn>;
    addGroupBy: ReturnType<typeof vi.fn>;
  };
  let adListQuery: {
    where: ReturnType<typeof vi.fn>;
    andWhere: ReturnType<typeof vi.fn>;
    select: ReturnType<typeof vi.fn>;
    orderBy: ReturnType<typeof vi.fn>;
    addOrderBy: ReturnType<typeof vi.fn>;
    skip: ReturnType<typeof vi.fn>;
    take: ReturnType<typeof vi.fn>;
    getRawMany: ReturnType<typeof vi.fn>;
    getManyAndCount: ReturnType<typeof vi.fn>;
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
      {
        adId: '2',
        orderId: '9',
        productSales: '10.00',
        deliveryCharged: '0.00',
        deliveryCost: '1.00',
        productCosts: '2.00',
      },
    ];
    const ads = [
      { id: 1, totalSpend: '999.00', adName: 'Serum ad' },
      { id: 2, totalSpend: '999.00', adName: 'Cream ad' },
    ];
    adListQuery = {
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      addOrderBy: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      take: vi.fn().mockReturnThis(),
      getRawMany: vi.fn().mockResolvedValue([{ id: 1 }, { id: 2 }]),
      getManyAndCount: vi.fn().mockResolvedValue([[ads[0]], 2]),
    };
    const dataSource = {
      getRepository: vi.fn(
        (
          entity:
            | typeof Ad
            | typeof Order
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
              find: vi.fn().mockResolvedValue(ads),
              createQueryBuilder: vi.fn(() => adListQuery),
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
                  amount: '3.00',
                },
                {
                  adId: '2',
                  amount: '5.00',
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
    const ads = await service.findAll();
    const [ad] = ads;

    expect(orderQuery.groupBy).toHaveBeenCalledWith('a.id');
    expect(orderQuery.addGroupBy).toHaveBeenCalledWith('o.id');
    expect(orderQuery.addGroupBy).toHaveBeenCalledWith('o.deliveryCharged');
    expect(orderQuery.addGroupBy).toHaveBeenCalledWith('o.deliveryCost');
    expect(ad).toMatchObject({
      deliveredOrdersCount: 1,
      ordersProfit: '13.00',
      totalSpend: '3.00',
      windsorAdvertisingSpend: '3.00',
      netProfit: '10.00',
    });
    expect(ad).not.toHaveProperty('manualAdvertisingSpend');
  });

  it('combines list filters and aggregates matching ads beyond the current page', async () => {
    const result = await service.findPage({
      search: 'serum',
      status: 'active',
      isActive: true,
      campaignName: 'summer',
      adSetName: 'retargeting',
      page: 1,
      limit: 1,
    });

    expect(adListQuery.where).toHaveBeenCalledWith(
      expect.stringContaining('ad.adName ILIKE :search'),
      { search: '%serum%' },
    );
    expect(adListQuery.andWhere).toHaveBeenCalledWith(
      'ad.status = :status',
      { status: 'active' },
    );
    expect(adListQuery.andWhere).toHaveBeenCalledWith(
      'ad.isActive = :isActive',
      { isActive: true },
    );
    expect(adListQuery.andWhere).toHaveBeenCalledWith(
      'ad.campaignName ILIKE :campaignName',
      { campaignName: '%summer%' },
    );
    expect(adListQuery.andWhere).toHaveBeenCalledWith(
      'ad.adSetName ILIKE :adSetName',
      { adSetName: '%retargeting%' },
    );
    expect(adListQuery.skip).toHaveBeenCalledWith(0);
    expect(adListQuery.take).toHaveBeenCalledWith(1);
    expect(result.data).toHaveLength(1);
    expect(result.meta).toEqual({
      total: 2,
      page: 1,
      limit: 1,
      totalPages: 2,
    });
    expect(result.summary).toMatchObject({
      adCount: 2,
      deliveredOrdersCount: 2,
      ordersProfit: '20.00',
      totalSpend: '8.00',
      netProfit: '12.00',
    });
  });
});
