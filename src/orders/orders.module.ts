import { Module } from '@nestjs/common';
import { OrdersService } from './orders.service.js';
import { OrdersController } from './orders.controller.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from './entities/order.entity.js';
import { OrderItem } from './entities/order-item.entity.js';
import { Product } from '../products/entities/product.entity.js';
import { Ad } from '../ads/entities/ad.entity.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { FinanceModule } from '../finance/finance.module.js';

@Module({
  controllers: [OrdersController],
  providers: [OrdersService],
  imports: [
    TypeOrmModule.forFeature([Order, OrderItem, Product, Ad]),
    InventoryModule,
    FinanceModule,
  ],
})
export class OrdersModule {}
