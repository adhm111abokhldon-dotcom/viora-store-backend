import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Ad } from '../ads/entities/ad.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { FinanceModule } from '../finance/finance.module.js';
import { Order } from '../orders/entities/order.entity.js';
import { AdvertisingPerformanceController } from './advertising-performance.controller.js';
import { AdvertisingPerformanceService } from './advertising-performance.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Ad, AdvertisingExpense, Order]),
    FinanceModule,
  ],
  controllers: [AdvertisingPerformanceController],
  providers: [AdvertisingPerformanceService],
  exports: [AdvertisingPerformanceService],
})
export class AdvertisingPerformanceModule {}
