import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Purchase } from "./entities/purchase.entity.js";
import { PurchaseItem } from "./entities/purchase-item.entity.js";
import { Product } from "../products/entities/product.entity.js";
import { CloudinaryModule } from "../cloudinary/cloudinary.module.js";
import { InventoryModule } from "../inventory/inventory.module.js";
import { PurchasesController } from "./purchases.controller.js";
import { PurchasesService } from "./purchases.service.js";

@Module({
  imports: [
    TypeOrmModule.forFeature([Purchase, PurchaseItem, Product]),
    CloudinaryModule,
    InventoryModule,
  ],
  controllers: [PurchasesController],
  providers: [PurchasesService],
  exports: [PurchasesService],
})
export class PurchasesModule {}