import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AdsService } from './ads.service.js';
import { AdsController } from './ads.controller.js';
import { WindsorSyncState } from './entities/windsor-sync-state.entity.js';
import { Ad } from './entities/ad.entity.js';
import { WindsorAdDailySpend } from './entities/windsor-ad-daily-spend.entity.js';
import { FinanceModule } from '../finance/finance.module.js';
// Keep the legacy table mapped to preserve existing manual records while sync is enabled.
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([
      Ad,
      WindsorAdDailySpend,
      WindsorSyncState,
      AdvertisingExpense,
    ]),
    FinanceModule,
  ],
  controllers: [AdsController],
  providers: [AdsService],
})
export class AdsModule {}
