import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';

import { AdvertisingExpensesService } from './advertising-expenses.service.js';
import { CreateAdvertisingExpenseDto } from './dto/create-advertising-expense.dto.js';
import { UpdateAdvertisingExpenseDto } from './dto/update-advertising-expense.dto.js';

@Controller('advertising-expenses')
export class AdvertisingExpensesController {
  constructor(
    private readonly advertisingExpensesService: AdvertisingExpensesService,
  ) {}

  @Post()
  create(@Body() dto: CreateAdvertisingExpenseDto) {
    return this.advertisingExpensesService.create(dto);
  }

  @Get()
  findAll(
    @Query('adId') adId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.advertisingExpensesService.findAll({
      adId: adId ? parseInt(adId, 10) : undefined,
      from,
      to,
    });
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.advertisingExpensesService.findOne(id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateAdvertisingExpenseDto,
  ) {
    return this.advertisingExpensesService.update(id, dto);
  }

  @Patch(':id/remove')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.advertisingExpensesService.remove(id);
  }
}
