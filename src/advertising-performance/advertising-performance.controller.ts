import {
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';

import { resolveDateRange } from '../common/date-range.js';
import { AdvertisingPerformanceService } from './advertising-performance.service.js';

@Controller('advertising-performance')
export class AdvertisingPerformanceController {
  constructor(
    private readonly advertisingPerformanceService: AdvertisingPerformanceService,
  ) {}

  @Get(':adId')
  async getDailyPerformance(
    @Param('adId', ParseIntPipe) adId: number,
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page = 1,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit = 50,
  ) {
    return this.advertisingPerformanceService.getDailyPerformance(
      adId,
      resolveDateRange(range, from, to),
      page,
      limit,
    );
  }

  @Get()
  async getAllAdsPerformance(
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page = 1,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit = 50,
  ) {
    return this.advertisingPerformanceService.getAllAdsPerformance(
      resolveDateRange(range, from, to),
      page,
      limit,
    );
  }
}
