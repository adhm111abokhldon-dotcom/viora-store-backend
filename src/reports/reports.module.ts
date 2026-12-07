import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';
import { Order } from '../orders/entities/order.entity.js';
import { OrderItem } from '../orders/entities/order-item.entity.js';
import { Product } from '../products/entities/product.entity.js';
import { Ad } from '../ads/entities/ad.entity.js';
import { AdvertisingExpense } from '../advertising-expenses/entities/advertising-expense.entity.js';
import { Purchase } from '../purchases/entities/purchase.entity.js';
import { PurchaseItem } from '../purchases/entities/purchase-item.entity.js';
import { FinanceModule } from '../finance/finance.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Order,
      OrderItem,
      Product,
      Ad,
      AdvertisingExpense,
      Purchase,
      PurchaseItem,
    ]),
    FinanceModule,
  ],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
