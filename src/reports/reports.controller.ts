import {
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';

import { ReportsService } from './reports.service.js';
import { AdvertisingPerformanceService } from '../advertising-performance/advertising-performance.service.js';

type ReportData = Record<string, unknown> | unknown[];

@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reportsService: ReportsService,
    private readonly advertisingPerformanceService: AdvertisingPerformanceService,
  ) {}

  private withRangeMetadata(
    data: ReportData,
    presetLabel: string,
    range: string,
  ) {
    if (Array.isArray(data)) {
      return data;
    }

    return { ...data, preset: presetLabel, range };
  }

  @Get()
  async getSummary(
    @Query('range') range = 'last-7-days',
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const preset = this.reportsService.getDatePresets(range, from, to);
    const fromDate =
      range === 'all-time' ? undefined : (from ?? preset.start ?? undefined);
    const toDate =
      range === 'all-time' ? undefined : (to ?? preset.end ?? undefined);
    const data = await this.reportsService.getOrderStatusDistribution(
      fromDate,
      toDate,
    );

    return this.withRangeMetadata(
      data,
      preset.label || 'Custom range',
      range,
    );
  }

  @Get('delivery-metrics')
  async getDeliveryMetrics(
    @Query('range') range = 'last-7-days',
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const preset = this.reportsService.getDatePresets(range, from, to);
    const fromDate =
      range === 'all-time' ? undefined : (from ?? preset.start ?? undefined);
    const toDate =
      range === 'all-time' ? undefined : (to ?? preset.end ?? undefined);
    const data = await this.reportsService.getDeliveryMetrics(
      fromDate,
      toDate,
    );

    return this.withRangeMetadata(
      data,
      preset.label || 'Custom range',
      range,
    );
  }

  @Get('top-products')
  async getTopProducts(
    @Query('range') range = 'last-7-days',
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit', new DefaultValuePipe(5), ParseIntPipe) limit = 5,
  ) {
    const preset = this.reportsService.getDatePresets(range, from, to);
    const fromDate =
      range === 'all-time' ? undefined : (from ?? preset.start ?? undefined);
    const toDate =
      range === 'all-time' ? undefined : (to ?? preset.end ?? undefined);
    const data = await this.reportsService.getTopProducts(
      fromDate,
      toDate,
      limit,
    );

    return this.withRangeMetadata(
      data,
      preset.label || 'Custom range',
      range,
    );
  }

  @Get('sales-by-day')
  async getSalesByDay(
    @Query('range') range = 'last-7-days',
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const preset = this.reportsService.getDatePresets(range, from, to);
    const fromDate =
      range === 'all-time' ? undefined : (from ?? preset.start ?? undefined);
    const toDate =
      range === 'all-time' ? undefined : (to ?? preset.end ?? undefined);
    const data = await this.reportsService.getSalesByDay(fromDate, toDate);

    return this.withRangeMetadata(
      data,
      preset.label || 'Custom range',
      range,
    );
  }

  @Get('ad-performance/:adId')
  async getAdPerformance(
    @Param('adId', ParseIntPipe) adId: number,
    @Query('range') range = 'last-7-days',
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const preset = this.reportsService.getDatePresets(range, from, to);
    const fromDate =
      range === 'all-time' ? undefined : (from ?? preset.start ?? undefined);
    const toDate =
      range === 'all-time' ? undefined : (to ?? preset.end ?? undefined);
    const data = await this.advertisingPerformanceService.getDailyPerformance(
      adId,
      fromDate,
      toDate,
    );

    return this.withRangeMetadata(
      data,
      preset.label || 'Custom range',
      range,
    );
  }
}
