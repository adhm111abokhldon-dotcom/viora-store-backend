import {
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';

import { AdvertisingPerformanceService } from '../advertising-performance/advertising-performance.service.js';
import { resolveDateRange, ResolvedDateRange } from '../common/date-range.js';
import { ReportsService } from './reports.service.js';

type ReportData = Record<string, unknown> | unknown[];

@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reportsService: ReportsService,
    private readonly advertisingPerformanceService: AdvertisingPerformanceService,
  ) {}

  private withRangeMetadata(data: ReportData, range: ResolvedDateRange) {
    if (Array.isArray(data)) {
      return data;
    }

    return { ...data, preset: range.label, range: range.preset };
  }

  @Get()
  async getSummary(
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const resolvedRange = resolveDateRange(range, from, to);
    const data = await this.reportsService.getSummary(resolvedRange);
    return this.withRangeMetadata(data, resolvedRange);
  }

  @Get('collections')
  async getCollections(
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const dates = resolveDateRange(
      range ?? (from || to ? 'custom' : 'max'),
      from,
      to,
    );
    return this.withRangeMetadata(
      await this.reportsService.getCollections(dates),
      dates,
    );
  }

  @Get('delivery-metrics')
  async getDeliveryMetrics(
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const resolvedRange = resolveDateRange(range, from, to);
    const data = await this.reportsService.getDeliveryMetrics(resolvedRange);
    return this.withRangeMetadata(data, resolvedRange);
  }

  @Get('top-products')
  async getTopProducts(
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit', new DefaultValuePipe(5), ParseIntPipe) limit = 5,
  ) {
    const resolvedRange = resolveDateRange(range, from, to);
    const data = await this.reportsService.getTopProducts(resolvedRange, limit);
    return this.withRangeMetadata(data, resolvedRange);
  }

  @Get('product-performance')
  async getProductPerformance(
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit', new DefaultValuePipe(5), ParseIntPipe) limit = 5,
  ) {
    const resolvedRange = resolveDateRange(range, from, to);
    const data = await this.reportsService.getProductPerformance(
      resolvedRange,
      limit,
    );
    return this.withRangeMetadata(data, resolvedRange);
  }

  @Get('sales-by-day')
  async getSalesByDay(
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const resolvedRange = resolveDateRange(range, from, to);
    const data = await this.reportsService.getSalesByDay(resolvedRange);
    return this.withRangeMetadata(data, resolvedRange);
  }

  @Get('sales-by-month')
  getSalesByMonth(
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.reportsService.getSalesByMonth(
      resolveDateRange(range, from, to),
    );
  }

  @Get('ad-performance/:adId')
  async getAdPerformance(
    @Param('adId', ParseIntPipe) adId: number,
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const resolvedRange = resolveDateRange(range, from, to);
    const data = await this.advertisingPerformanceService.getDailyPerformance(
      adId,
      resolvedRange,
    );
    return this.withRangeMetadata(data, resolvedRange);
  }
}
