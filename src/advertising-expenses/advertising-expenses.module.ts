import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AdvertisingExpensesService } from './advertising-expenses.service.js';
import { AdvertisingExpensesController } from './advertising-expenses.controller.js';
import { AdvertisingExpense } from './entities/advertising-expense.entity.js';
import { Ad } from '../ads/entities/ad.entity.js';
import { FinanceModule } from '../finance/finance.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([AdvertisingExpense, Ad]),
    FinanceModule,
  ],
  controllers: [AdvertisingExpensesController],
  providers: [AdvertisingExpensesService],
  exports: [AdvertisingExpensesService],
})
export class AdvertisingExpensesModule {}
