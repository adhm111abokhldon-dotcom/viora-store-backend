import {
  BadRequestException,
  Controller,
  DefaultValuePipe,
  Get,
  Post,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';

import { AdsService } from './ads.service.js';

@Controller('ads')
export class AdsController {
  constructor(private readonly adsService: AdsService) {}

  @Post('sync')
  syncFromWindsor() {
    return this.adsService.syncFromWindsor();
  }

  @Get()
  findAll(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('isActive') isActive?: string,
    @Query('campaignName') campaignName?: string,
    @Query('adSetName') adSetName?: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page = 1,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit = 20,
  ) {
    return this.adsService.findPage({
      search,
      status,
      isActive: this.parseBooleanFilter('isActive', isActive),
      campaignName,
      adSetName,
      page,
      limit,
    });
  }

  @Get('sync-status')
  syncStatus() {
    return this.adsService.syncStatus();
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.adsService.findOne(id);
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
