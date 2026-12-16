import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { join } from 'path';
import { applicationOptions } from './database/config.js';

import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ProductsModule } from './products/products.module.js';
import { OrdersModule } from './orders/orders.module.js';

import { AdsModule } from './ads/ads.module.js';
import { PurchasesModule } from './purchases/purchases.module.js';
import { CloudinaryModule } from './cloudinary/cloudinary.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { FinanceModule } from './finance/finance.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { AdvertisingPerformanceModule } from './advertising-performance/advertising-performance.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
    }),

    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: () => ({
        ...applicationOptions(process.env),
        migrations:
          process.env.NODE_ENV === 'test'
            ? [join(import.meta.dirname, 'database', 'migrations', '!(*.spec).{js,ts}')]
            : [],
      }),
    }),

    ProductsModule,
    OrdersModule,
    AdsModule,
    PurchasesModule,
    InventoryModule,
    CloudinaryModule,
    FinanceModule,
    ReportsModule,
    AdvertisingPerformanceModule,
  ],

  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
