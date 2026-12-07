import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';

import { ReportsService } from './reports.service.js';

type ReportData = Record<string, unknown> | unknown[];

@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  private withRangeMetadata(
    data: ReportData,
    presetLabel: string,
    range: string,
  ) {
    if (Array.isArray(data)) {
      return { data, preset: presetLabel, range };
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
    const data =
      range === 'all-time' || !from
        ? await this.reportsService.getOrderStatusDistribution()
        : await this.reportsService.getOrderStatusDistribution(from, to);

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
    const data =
      range === 'all-time' || !from
        ? await this.reportsService.getDeliveryMetrics()
        : await this.reportsService.getDeliveryMetrics(from, to);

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
    @Query('limit') limit = '5',
  ) {
    const preset = this.reportsService.getDatePresets(range, from, to);
    const data =
      range === 'all-time' || !from
        ? await this.reportsService.getTopProducts(undefined, undefined, Number(limit))
        : await this.reportsService.getTopProducts(from, to, Number(limit));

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
    const data =
      range === 'all-time' || !from
        ? await this.reportsService.getSalesByDay()
        : await this.reportsService.getSalesByDay(from, to);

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
    const start = from ?? preset.start?.toISOString().slice(0, 10);
    const end = to ?? preset.end?.toISOString().slice(0, 10);

    if (!start || !end) {
      return this.withRangeMetadata(
        {},
        preset.label || 'Custom range',
        range,
      );
    }

    const data = await this.reportsService.getAdvertisingPerformance(
      adId,
      start,
      end,
    );

    return this.withRangeMetadata(
      data,
      preset.label || 'Custom range',
      range,
    );
  }
}
