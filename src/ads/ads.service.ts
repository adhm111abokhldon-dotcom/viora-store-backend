import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { DataSource, In } from 'typeorm';

import { Ad } from './entities/ad.entity.js';
import {
  applyAdListFilters,
  type AdListQuery,
  validateAdListFilters,
} from './ad-list.query.js';
import { WindsorSyncState } from './entities/windsor-sync-state.entity.js';
import { WindsorAdDailySpend } from './entities/windsor-ad-daily-spend.entity.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';
import { AdStatus } from './enums/ad-status.enum.js';
import { FinanceService } from '../finance/finance.service.js';
import { formatDateInTimeZone } from '../common/date-range.js';

interface WindsorAdRow {
  ad_id: string;
  ad_name: string;
  adset_id?: string | null;
  adset_name?: string | null;
  campaign_id?: string | null;
  campaign?: string | null;
  spend: number | string | null;
  date?: string | null;
  status?: string | null;
  effective_status?: string | null;
  account_currency?: string | null;
}

interface AdProfitMetric {
  deliveredOrdersCount: number;
  ordersProfitCents: number;
}

interface AdSpendMetric {
  windsorSpendCents: number;
}

@Injectable()
export class AdsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly financeService: FinanceService,
  ) {}

  private mapAdStatus(row: WindsorAdRow): AdStatus {
    const sourceStatus = row.status?.toUpperCase();
    const effectiveStatus = row.effective_status?.toUpperCase();

    if (
      [sourceStatus, effectiveStatus].some(
        (status) => status === 'DELETED' || status === 'ARCHIVED',
      )
    ) {
      return AdStatus.CANCELLED;
    }

    if (sourceStatus === 'ACTIVE' && effectiveStatus === 'ACTIVE') {
      return AdStatus.ACTIVE;
    }

    return AdStatus.INACTIVE;
  }

  private convertSpendToUsd(
    spend: number | string | null,
    currency: string | null | undefined,
  ): string {
    const amount = Number(spend ?? 0);

    if (!Number.isFinite(amount) || amount < 0) {
      throw new BadRequestException('Invalid Windsor ad spend');
    }

    const normalizedCurrency = currency?.toUpperCase();

    if (normalizedCurrency === 'USD') {
      return this.financeService.fromCents(this.financeService.toCents(amount));
    }

    if (normalizedCurrency === 'AED') {
      const rate = Number(
        this.configService.get('WINDSOR_AED_TO_USD_RATE') ?? 3.67,
      );

      if (!Number.isFinite(rate) || rate <= 0) {
        throw new InternalServerErrorException(
          'Invalid AED to USD conversion rate',
        );
      }

      return this.financeService.fromCents(
        this.financeService.toCents(amount / rate),
      );
    }

    throw new BadRequestException(
      `Unsupported Windsor currency: ${normalizedCurrency ?? 'unknown'}`,
    );
  }

  async syncStatus() {
    const state = await this.dataSource
      .getRepository(WindsorSyncState)
      .findOneBy({ id: 1 });
    return {
      lastSyncedAt: state?.lastSyncedAt ?? null,
      coverage: state?.coverage ?? 'unknown',
      todayMayBePartial: true,
    };
  }

  // SYNC ADS FROM WINDSOR
  async syncFromWindsor() {
    const apiKey = this.configService.get<string>('WINDSOR_API_KEY');
    const accountId = this.configService.get<string>(
      'WINDSOR_FACEBOOK_ACCOUNT_ID',
    );

    if (!apiKey || !accountId) {
      throw new InternalServerErrorException(
        'Windsor API configuration is missing',
      );
    }

    const startDate =
      this.configService.get<string>('WINDSOR_SYNC_START_DATE') ?? '2026-01-01';

    const endDate = formatDateInTimeZone(new Date());

    const fields = [
      'ad_id',
      'ad_name',
      'adset_id',
      'adset_name',
      'campaign_id',
      'campaign',
      'date',
      'spend',
      'status',
      'effective_status',
      'account_currency',
    ];

    const url = new URL('https://connectors.windsor.ai/facebook');

    url.searchParams.set('api_key', apiKey);
    url.searchParams.set('fields', fields.join(','));
    url.searchParams.set('select_accounts', accountId);
    url.searchParams.set('date_from', startDate);
    url.searchParams.set('date_to', endDate);
    url.searchParams.set('include_objects_without_insights', 'true');
    url.searchParams.set('_renderer', 'json');

    // Issue a monotonic ticket across instances before making the HTTP request.
    // Never hold a transaction or a connection open while waiting on Windsor.
    const [ticket] = await this.dataSource.query<{ issued: string }[]>(`
      INSERT INTO windsor_sync_state (id,issued) VALUES (1,1)
      ON CONFLICT (id) DO UPDATE SET issued=windsor_sync_state.issued+1
      RETURNING issued
    `);
    let response: Response;

    try {
      response = await fetch(url, {
        headers: {
          'User-Agent': 'Windsor/1.0',
        },
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new ServiceUnavailableException('Could not connect to Windsor.ai');
    }

    if (!response.ok) {
      throw new BadGatewayException(
        `Windsor.ai request failed with status ${response.status}`,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new BadGatewayException('Invalid Windsor JSON');
    }
    const envelope = payload as {
      data?: unknown;
      error?: unknown;
      errors?: unknown[];
      partial?: boolean;
      complete?: boolean;
      has_more?: boolean;
      next?: unknown;
    } | null;
    const rows = Array.isArray(payload) ? payload : envelope?.data;
    if (!Array.isArray(rows) || envelope?.error || envelope?.errors?.length) {
      throw new BadGatewayException(
        'Invalid response received from Windsor.ai',
      );
    }

    // A normal data array does not certify a full snapshot. Even explicit
    // coverage flags are informational, only supplied ad/date keys are written.
    const coverage =
      response.status === 206 ||
      envelope?.partial ||
      envelope?.has_more ||
      envelope?.next ||
      envelope?.complete === false
        ? 'partial'
        : envelope?.complete === true
          ? 'complete'
          : 'unknown';
    const syncDate = new Date();
    const adsByExternalId = new Map<
      string,
      {
        externalAdId: string;
        adName: string;
        campaignId: string | null;
        campaignName: string | null;
        adSetId: string | null;
        adSetName: string | null;
        totalSpendCents: number;
        status: AdStatus;
      }
    >();
    const dailySpendByKey = new Map<
      string,
      { externalAdId: string; date: string; amountCents: number }
    >();

    for (const row of rows as WindsorAdRow[]) {
      if (!row?.ad_id || !row.ad_name) {
        throw new BadGatewayException(
          'Windsor returned an ad without its ID or name',
        );
      }

      const status = this.mapAdStatus(row);
      const externalAdId = String(row.ad_id);
      const spendCents =
        row.spend == null
          ? 0
          : this.financeService.toCents(
              this.convertSpendToUsd(row.spend, row.account_currency),
            );
      const ad = adsByExternalId.get(externalAdId);
      if (ad) {
        ad.adName = row.ad_name;
        ad.campaignId = row.campaign_id ?? null;
        ad.campaignName = row.campaign ?? null;
        ad.adSetId = row.adset_id ?? null;
        ad.adSetName = row.adset_name ?? null;
        ad.totalSpendCents += spendCents;
        ad.status = status;
      } else {
        adsByExternalId.set(externalAdId, {
          externalAdId,
          adName: row.ad_name,
          campaignId: row.campaign_id ?? null,
          campaignName: row.campaign ?? null,
          adSetId: row.adset_id ?? null,
          adSetName: row.adset_name ?? null,
          totalSpendCents: spendCents,
          status,
        });
      }

      if (!row.date && spendCents !== 0) {
        throw new BadGatewayException('Windsor returned spend without a date');
      }
      if (row.date && row.spend != null) {
        const dateValue = new Date(`${row.date}T00:00:00.000Z`);
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(row.date) ||
          Number.isNaN(dateValue.getTime()) ||
          dateValue.toISOString().slice(0, 10) !== row.date
        ) {
          throw new BadGatewayException(
            'Windsor returned an invalid ad spend date',
          );
        }

        const key = `${externalAdId}|${row.date}`;
        const dailySpend = dailySpendByKey.get(key);
        if (dailySpend) {
          dailySpend.amountCents += spendCents;
        } else {
          dailySpendByKey.set(key, {
            externalAdId,
            date: row.date,
            amountCents: spendCents,
          });
        }
      }
    }

    const ads = Array.from(adsByExternalId.values()).map((ad) => ({
      externalAdId: ad.externalAdId,
      adName: ad.adName,
      campaignId: ad.campaignId,
      campaignName: ad.campaignName,
      adSetId: ad.adSetId,
      adSetName: ad.adSetName,
      totalSpend: this.financeService.fromCents(ad.totalSpendCents),
      status: ad.status,
      isActive: ad.status === AdStatus.ACTIVE,
      lastSyncedAt: syncDate,
    }));

    const applied = await this.dataSource.transaction(async (manager) => {
      // The conditional update serializes commits and is rolled back together
      // with any failed batch. Late older responses cannot replace newer rows.
      const accepted = await manager.query<{ applied: string }[]>(
        `
        WITH accepted AS (
          UPDATE windsor_sync_state
          SET applied=$1, "lastSyncedAt"=$2, coverage=$3
          WHERE id=1 AND applied < $1
          RETURNING applied
        ) SELECT applied FROM accepted
      `,
        [ticket.issued, syncDate, coverage],
      );
      if (!accepted.length) return false;
      if (ads.length > 0) {
        const adRepository = manager.getRepository(Ad);
        const batchSize = 1000;
        for (let i = 0; i < ads.length; i += batchSize) {
          await adRepository.upsert(ads.slice(i, i + batchSize), [
            'externalAdId',
          ]);
        }

        if (dailySpendByKey.size > 0) {
          const persistedAds = await adRepository.find({
            select: { id: true, externalAdId: true },
            where: { externalAdId: In(ads.map((ad) => ad.externalAdId)) },
          });
          const adIds = new Map(
            persistedAds.map((ad) => [ad.externalAdId, ad.id]),
          );
          const dailySpend = Array.from(dailySpendByKey.values()).flatMap(
            ({ externalAdId, date, amountCents }) => {
              const adId = adIds.get(externalAdId);
              return adId === undefined
                ? []
                : [
                    {
                      adId,
                      date,
                      amount: this.financeService.fromCents(amountCents),
                    },
                  ];
            },
          );

          for (let i = 0; i < dailySpend.length; i += batchSize) {
            await manager
              .getRepository(WindsorAdDailySpend)
              .upsert(dailySpend.slice(i, i + batchSize), ['adId', 'date']);
          }
        }
        // Reconcile the cache from all stored daily rows, including dates
        // missing from this response. Reports always read the daily table.
        await manager.query(
          `
          UPDATE ads a SET "totalSpend"=COALESCE((
            SELECT SUM(w.amount) FROM windsor_ad_daily_spend w WHERE w."adId"=a.id
          ),0)
          WHERE a."externalAdId"=ANY($1::varchar[])
        `,
          [ads.map((ad) => ad.externalAdId)],
        );
      }
      return true;
    });

    return {
      syncedAds: applied ? ads.length : 0,
      syncedAt: applied ? syncDate : null,
      lastSyncedAt: applied ? syncDate : (await this.syncStatus()).lastSyncedAt,
      skippedAsStale: !applied,
      coverage,
      todayMayBePartial: true,
      data: await this.findAll(),
    };
  }

  // GET PROFIT METRICS BY AD
  private async getProfitMetricsByAd(
    ids?: number[],
  ): Promise<Map<number, AdProfitMetric>> {
    const orders = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('o')
      .innerJoin('o.ad', 'a')
      .innerJoin('o.items', 'oi')
      .select('a.id', 'adId')
      .addSelect('o.id', 'orderId')
      .addSelect('SUM(oi.unitSalePrice * oi.quantity)', 'productSales')
      .addSelect('o.deliveryCharged', 'deliveryCharged')
      .addSelect('o.deliveryCost', 'deliveryCost')
      .addSelect('SUM(oi.unitCost * oi.quantity)', 'productCosts')
      .where('o.status = :status', {
        status: OrderStatus.DELIVERED,
      })
      .andWhere('o.deliveredAt IS NOT NULL')
      .groupBy('a.id')
      .addGroupBy('o.id')
      .addGroupBy('o.deliveryCharged')
      .addGroupBy('o.deliveryCost');
    if (ids) orders.andWhere('a.id = ANY(:ids)', { ids });
    // Aggregate once per order before counting delivery, and return one row per ad.
    const [sql, params] = orders.getQueryAndParameters();
    const rows = await this.dataSource.query<
      {
        adId: number;
        count: string;
        profit: string;
      }[]
    >(
      `
      SELECT "adId",COUNT(*) AS count,
        SUM("productSales" - "productCosts" + "deliveryCharged" - "deliveryCost") AS profit
      FROM (${sql}) AS delivered
      GROUP BY "adId"
    `,
      params,
    );
    return new Map(
      rows.map((row) => [
        Number(row.adId),
        {
          deliveredOrdersCount: Number(row.count),
          ordersProfitCents: this.financeService.toCents(row.profit),
        },
      ]),
    );
  }

  private async getSpendMetricsByAd(
    ids?: number[],
  ): Promise<Map<number, AdSpendMetric>> {
    const query = this.dataSource
      .getRepository(WindsorAdDailySpend)
      .createQueryBuilder('spend')
      .select('spend.adId', 'adId')
      .addSelect('SUM(spend.amount)', 'amount')
      .groupBy('spend.adId');
    if (ids) query.andWhere('spend.adId = ANY(:ids)', { ids });
    const windsorRows = await query.getRawMany<{
      adId: number | string;
      amount: string;
    }>();
    const metrics = new Map<number, AdSpendMetric>();
    for (const row of windsorRows) {
      const adId = Number(row.adId);
      const metric = metrics.get(adId) ?? {
        windsorSpendCents: 0,
      };
      metric.windsorSpendCents += this.financeService.toCents(row.amount);
      metrics.set(adId, metric);
    }
    return metrics;
  }

  private attachMetrics(
    ad: Ad,
    metrics: Map<number, AdProfitMetric>,
    spendMetrics: Map<number, AdSpendMetric>,
  ) {
    const metric = metrics.get(ad.id) ?? {
      deliveredOrdersCount: 0,
      ordersProfitCents: 0,
    };

    const spendMetric = spendMetrics.get(ad.id) ?? {
      windsorSpendCents: 0,
    };
    const spendCents = spendMetric.windsorSpendCents;

    return Object.assign(new Ad(), ad, {
      totalSpend: this.financeService.fromCents(spendCents),
      windsorAdvertisingSpend: this.financeService.fromCents(
        spendMetric.windsorSpendCents,
      ),
      todayMayBePartial: true,
      advertisingSpendCoverage:
        'Windsor daily spend since sync start; lifetime totals excluded',
      deliveredOrdersCount: metric.deliveredOrdersCount,
      ordersProfit: this.financeService.fromCents(metric.ordersProfitCents),
      netProfit: this.financeService.fromCents(
        metric.ordersProfitCents - spendCents,
      ),
    });
  }

  // GET ALL ADS
  async findAll() {
    const [ads, metrics, spendMetrics] = await Promise.all([
      this.dataSource.getRepository(Ad).find({
        order: { createdAt: 'DESC' },
      }),
      this.getProfitMetricsByAd(),
      this.getSpendMetricsByAd(),
    ]);

    return ads.map((ad) => this.attachMetrics(ad, metrics, spendMetrics));
  }

  async findPage(query: AdListQuery) {
    if (!Number.isSafeInteger(query.page) || query.page < 1) {
      throw new BadRequestException('Page must be a positive integer');
    }
    if (
      !Number.isSafeInteger(query.limit) ||
      query.limit < 1 ||
      query.limit > 100
    ) {
      throw new BadRequestException('Limit must be between 1 and 100');
    }
    validateAdListFilters(query);

    const repository = this.dataSource.getRepository(Ad);
    const buildQuery = () => {
      const builder = repository.createQueryBuilder('ad');
      applyAdListFilters(builder, query);
      return builder
        .orderBy('ad.createdAt', 'DESC')
        .addOrderBy('ad.id', 'DESC');
    };

    const matchingIds = await buildQuery()
      .select('ad.id', 'id')
      .getRawMany<{ id: number | string }>();
    const matchingAdIds = matchingIds.map(({ id }) => Number(id));
    const [pageResult, metrics, spendMetrics] = await Promise.all([
      buildQuery()
        .skip((query.page - 1) * query.limit)
        .take(query.limit)
        .getManyAndCount(),
      this.getProfitMetricsByAd(matchingAdIds),
      this.getSpendMetricsByAd(matchingAdIds),
    ]);

    let deliveredOrdersCount = 0;
    let ordersProfitCents = 0;
    let windsorSpendCents = 0;
    for (const adId of matchingAdIds) {
      const profit = metrics.get(adId);
      const spend = spendMetrics.get(adId);
      deliveredOrdersCount += profit?.deliveredOrdersCount ?? 0;
      ordersProfitCents += profit?.ordersProfitCents ?? 0;
      windsorSpendCents += spend?.windsorSpendCents ?? 0;
    }

    const [ads, total] = pageResult;
    return {
      data: ads.map((ad) => this.attachMetrics(ad, metrics, spendMetrics)),
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
      summary: {
        adCount: matchingAdIds.length,
        deliveredOrdersCount,
        ordersProfit: this.financeService.fromCents(ordersProfitCents),
        totalSpend: this.financeService.fromCents(windsorSpendCents),
        windsorAdvertisingSpend:
          this.financeService.fromCents(windsorSpendCents),
        netProfit: this.financeService.fromCents(
          ordersProfitCents - windsorSpendCents,
        ),
      },
    };
  }

  // GET ONE AD
  async findOne(id: number) {
    const ad = await this.dataSource.getRepository(Ad).findOneBy({ id });

    if (!ad) {
      throw new NotFoundException('Ad not found');
    }

    const [metrics, spendMetrics] = await Promise.all([
      this.getProfitMetricsByAd([id]),
      this.getSpendMetricsByAd([id]),
    ]);

    return this.attachMetrics(ad, metrics, spendMetrics);
  }
}
