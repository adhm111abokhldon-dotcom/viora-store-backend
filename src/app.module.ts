import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ProductsController } from './products/products.controller.js';
import { ProductsService } from './products/products.service.js';
import { ProductsModule } from './products/products.module.js';
import { OrdersModule } from './orders/orders.module.js';

import { AdsModule } from './ads/ads.module.js';
import { PurchasesModule } from './purchases/purchases.module.js';
import { CloudinaryModule } from './cloudinary/cloudinary.module.js';
import { InventoryModule } from './inventory/inventory.module.js';

@Module({
  imports: [
    ProductsModule,
    // Loads environment variables from .env
    ConfigModule.forRoot({
      isGlobal: true,
    }),

    // Connects TypeORM to PostgreSQL
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],

      useFactory: (configService: ConfigService) => ({
        type: 'postgres',

        host: configService.get<string>('DB_HOST'),
        port: configService.get<number>('DB_PORT'),
        username: configService.get<string>('DB_USERNAME'),
        password: configService.get<string>('DB_PASSWORD'),
        database: configService.get<string>('DB_DATABASE'),

        autoLoadEntities: true,

        synchronize: true,
      }),
    }),

    OrdersModule,
    AdsModule,
    PurchasesModule,
    OrdersModule,
    ProductsModule,
    InventoryModule,
    CloudinaryModule,
  ],

  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
