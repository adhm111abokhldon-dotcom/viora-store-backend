import {
  BadRequestException,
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
    @Query('adsPage', new DefaultValuePipe(1), ParseIntPipe) adsPage = 1,
    @Query('adsLimit', new DefaultValuePipe(20), ParseIntPipe) adsLimit = 20,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('isActive') isActive?: string,
    @Query('campaignName') campaignName?: string,
    @Query('adSetName') adSetName?: string,
  ) {
    return this.advertisingPerformanceService.getAllAdsPerformance(
      resolveDateRange(range, from, to),
      page,
      limit,
      adsPage,
      adsLimit,
      {
        search,
        status,
        isActive: this.parseBooleanFilter('isActive', isActive),
        campaignName,
        adSetName,
      },
    );
  }

  private parseBooleanFilter(
    name: string,
    value: string | undefined,
  ): boolean | undefined {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    throw new BadRequestException(`${name} must be true or false`);
  }
}
