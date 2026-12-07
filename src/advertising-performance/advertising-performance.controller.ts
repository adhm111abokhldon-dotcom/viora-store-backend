import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';

import { AdvertisingPerformanceService } from './advertising-performance.service.js';

@Controller('advertising-performance')
export class AdvertisingPerformanceController {
  constructor(
    private readonly advertisingPerformanceService: AdvertisingPerformanceService,
  ) {}

  @Get(':adId')
  async getDailyPerformance(
    @Param('adId', ParseIntPipe) adId: number,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.advertisingPerformanceService.getDailyPerformance(
      adId,
      from,
      to,
    );
  }

  @Get()
  async getAllAdsPerformance(
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.advertisingPerformanceService.getAllAdsPerformance(from, to);
  }
}
