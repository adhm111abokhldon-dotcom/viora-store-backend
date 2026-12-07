import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import { Ad } from './entities/ad.entity.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';
import { AdStatus } from './enums/ad-status.enum.js';


interface WindsorAdRow {
  ad_id: string;
  ad_name: string;
  adset_id?: string | null;
  adset_name?: string | null;
  campaign_id?: string | null;
  campaign?: string | null;
  spend: number | string | null;
  status?: string | null;
  effective_status?: string | null;
  account_currency?: string | null;
}

interface AdProfitMetric {
  deliveredOrdersCount: number;
  ordersProfitCents: number;
}

@Injectable()
export class AdsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  private toCents(value: string | number): number {
    return Math.round(Number(value) * 100);
  }

  private fromCents(value: number): string {
    return (value / 100).toFixed(2);
  }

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

    if (
      sourceStatus === 'ACTIVE' &&
      effectiveStatus === 'ACTIVE'
    ) {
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
      return this.fromCents(this.toCents(amount));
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

      return this.fromCents(this.toCents(amount / rate));
    }

    throw new BadRequestException(
      `Unsupported Windsor currency: ${normalizedCurrency ?? 'unknown'}`,
    );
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
      this.configService.get<string>('WINDSOR_SYNC_START_DATE') ??
      '2026-01-01';

    const endDate = new Date().toISOString().slice(0, 10);

    const fields = [
      'ad_id',
      'ad_name',
      'adset_id',
      'adset_name',
      'campaign_id',
      'campaign',
      'spend',
      'status',
      'effective_status',
      'account_currency',
    ];

    const url = new URL(
      'https://connectors.windsor.ai/facebook',
    );

    url.searchParams.set('api_key', apiKey);
    url.searchParams.set('fields', fields.join(','));
    url.searchParams.set('select_accounts', accountId);
    url.searchParams.set('date_from', startDate);
    url.searchParams.set('date_to', endDate);
    url.searchParams.set('include_objects_without_insights', 'true');
    url.searchParams.set('_renderer', 'json');

    let response: Response;

    try {
      response = await fetch(url, {
        headers: {
          'User-Agent': 'Windsor/1.0',
        },
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new ServiceUnavailableException(
        'Could not connect to Windsor.ai',
      );
    }

    if (!response.ok) {
      throw new BadGatewayException(
        `Windsor.ai request failed with status ${response.status}`,
      );
    }

    const payload: unknown = await response.json();

    const rows = Array.isArray(payload)
      ? payload
      : (payload as { data?: unknown })?.data;

    if (!Array.isArray(rows)) {
      throw new BadGatewayException(
        'Invalid response received from Windsor.ai',
      );
    }

    const syncDate = new Date();

    const ads = (rows as WindsorAdRow[]).map((row) => {
      if (!row.ad_id || !row.ad_name) {
        throw new BadGatewayException(
          'Windsor returned an ad without its ID or name',
        );
      }

      const status = this.mapAdStatus(row);

      return {
        externalAdId: String(row.ad_id),
        adName: row.ad_name,
        campaignId: row.campaign_id ?? null,
        campaignName: row.campaign ?? null,
        adSetId: row.adset_id ?? null,
        adSetName: row.adset_name ?? null,
        totalSpend: this.convertSpendToUsd(
          row.spend,
          row.account_currency,
        ),
        status,
        isActive: status === AdStatus.ACTIVE,
        lastSyncedAt: syncDate,
      };
    });

    if (ads.length > 0) {
      await this.dataSource.transaction(async (manager) => {
        await manager.getRepository(Ad).upsert(
          ads,
          ['externalAdId'],
        );
      });
    }

    return {
      syncedAds: ads.length,
      syncedAt: syncDate,
      data: await this.findAll(),
    };
  }

  // GET PROFIT METRICS BY AD
  private async getProfitMetricsByAd(): Promise<
    Map<number, AdProfitMetric>
  > {
    const rows = await this.dataSource
      .getRepository(Order)
      .createQueryBuilder('o')
      .innerJoin('o.ad', 'a')
      .innerJoin('o.items', 'oi')
      .select('a.id', 'adId')
      .addSelect('o.id', 'orderId')
      .addSelect('o.totalAmount', 'totalAmount')
      .addSelect('o.deliveryCost', 'deliveryCost')
      .addSelect(
        'SUM(oi.unitCost * oi.quantity)',
        'productCosts',
      )
      .where('o.status = :status', {
        status: OrderStatus.DELIVERED,
      })
      .groupBy('a.id')
      .addGroupBy('o.id')
      .addGroupBy('o.totalAmount')
      .getRawMany<{
        adId: string;
        orderId: string;
        totalAmount: string;
        deliveryCost: string;
        productCosts: string;
      }>();

    const metrics = new Map<number, AdProfitMetric>();

    for (const row of rows) {
      const adId = Number(row.adId);

      const orderProfitCents =
        this.toCents(row.totalAmount) -
        this.toCents(row.productCosts) -
        this.toCents(row.deliveryCost);

      const current = metrics.get(adId) ?? {
        deliveredOrdersCount: 0,
        ordersProfitCents: 0,
      };

      current.deliveredOrdersCount += 1;
      current.ordersProfitCents += orderProfitCents;

      metrics.set(adId, current);
    }

    return metrics;
  }

  private attachMetrics(
    ad: Ad,
    metrics: Map<number, AdProfitMetric>,
  ) {
    const metric = metrics.get(ad.id) ?? {
      deliveredOrdersCount: 0,
      ordersProfitCents: 0,
    };

    const spendCents = this.toCents(ad.totalSpend);

    return Object.assign(new Ad(), ad, {
      deliveredOrdersCount: metric.deliveredOrdersCount,
      ordersProfit: this.fromCents(
        metric.ordersProfitCents,
      ),
      netProfit: this.fromCents(
        metric.ordersProfitCents - spendCents,
      ),
    });
  }

  // GET ALL ADS
  async findAll() {
    const ads = await this.dataSource
      .getRepository(Ad)
      .find({
        order: { createdAt: 'DESC' },
      });

    const metrics = await this.getProfitMetricsByAd();

    return ads.map((ad) => this.attachMetrics(ad, metrics));
  }

  // GET ONE AD
  async findOne(id: number) {
    const ad = await this.dataSource
      .getRepository(Ad)
      .findOneBy({ id });

    if (!ad) {
      throw new NotFoundException('Ad not found');
    }

    const metrics = await this.getProfitMetricsByAd();

    return this.attachMetrics(ad, metrics);
  }
}