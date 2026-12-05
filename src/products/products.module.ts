import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';
import { ProductImagesService } from './product-images.service.js';

import { Product } from './entities/product.entity.js';
import { ProductImage } from './entities/product-image.entity.js';

import { CloudinaryModule } from '../cloudinary/cloudinary.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Product, ProductImage]),
    CloudinaryModule,
  ],
  controllers: [ProductsController],
  providers: [ProductsService, ProductImagesService],
  exports: [ProductsService, ProductImagesService],
})
export class ProductsModule {}
