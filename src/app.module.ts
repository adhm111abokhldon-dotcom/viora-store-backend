import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { join } from 'path';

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
      inject: [ConfigService],

      useFactory: (configService: ConfigService) => {
        const env = configService.get<string>('NODE_ENV');
        // Local databases created by synchronize may have no migration history.
        // Never rebuild populated columns or replay the initial schema on startup.
        const runMigrations = env === 'test' || env === 'production';
        return {
          type: 'postgres',

          host: configService.get<string>('DB_HOST'),
          port: configService.get<number>('DB_PORT'),
          username: configService.get<string>('DB_USERNAME'),
          password: configService.get<string>('DB_PASSWORD'),
          database: configService.get<string>('DB_DATABASE'),

          autoLoadEntities: true,

          extra: { options: '-c timezone=UTC' },
          synchronize: false,
          migrationsRun: runMigrations,
          installExtensions: runMigrations,
          migrations: [
            join(
              import.meta.dirname,
              'database',
              'migrations',
              '!(*.spec).{js,ts}',
            ),
          ],
        };
      },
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
