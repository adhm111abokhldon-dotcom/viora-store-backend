import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';

import { FilesInterceptor } from '@nestjs/platform-express';

import { ProductsService } from './products.service.js';
import { UpdateProductDto } from './dtos/update-product.dto.js';
import { ImageChanges } from './product-images.service.js';
import { plainToInstance } from 'class-transformer';
import { ProductUpdateRequestDto } from './dtos/product-update-request.dto.js';
import { validate } from 'class-validator';

@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  findAll() {
    return this.productsService.findAll();
  }

  @Get('search')
  search(@Query('name') name = '') {
    return this.productsService.searchProducts(name);
  }

  @Get(':slug')
  findOne(@Param('slug') slug: string) {
    return this.productsService.findOneBySlug(slug);
  }

  @Patch(':slug')
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      limits: {
        fileSize: 5 * 1024 * 1024,
      },
      fileFilter: (_req, file, callback) => {
        if (
          !['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)
        ) {
          return callback(
            new BadRequestException(
              'Only JPG, PNG and WEBP images are allowed',
            ),
            false,
          );
        }

        callback(null, true);
      },
    }),
  )
  async update(
    @Param('slug') slug: string,
    @Body('data') data: string,
    @UploadedFiles() files: Express.Multer.File[] = [],
  ) {
    if (!data) {
      throw new BadRequestException('Data field is required');
    }

    let parsedData: unknown;

    try {
      parsedData = JSON.parse(data);
    } catch {
      throw new BadRequestException('Invalid JSON in data field');
    }

    const request = plainToInstance(ProductUpdateRequestDto, parsedData);

    const errors = await validate(request, {
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
    });

    if (errors.length > 0) {
      throw new BadRequestException(errors);
    }

    const imageChanges = request.images ?? {};

    return this.productsService.update(
      slug,
      request.product,
      files,
      imageChanges,
    );
  }
}
