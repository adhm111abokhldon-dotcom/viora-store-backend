import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { Ad } from '../ads/entities/ad.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { WindsorAdDailySpend } from '../ads/entities/windsor-ad-daily-spend.entity.js';
import { FinanceModule } from '../finance/finance.module.js';
import { AdvertisingPerformanceModule } from '../advertising-performance/advertising-performance.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Order,
      OrderItem,
      Ad,
      AdvertisingExpense,
      WindsorAdDailySpend,
    ]),
    FinanceModule,
    AdvertisingPerformanceModule,
  ],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
