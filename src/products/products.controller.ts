import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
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
import { plainToInstance } from 'class-transformer';
import { ProductUpdateRequestDto } from './dtos/product-update-request.dto.js';
import { validate } from 'class-validator';

@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  findAll(
    @Query('search') search?: string,
    @Query('name') name?: string,
    @Query('brand') brand?: string,
    @Query('isAvailable') isAvailable?: string,
    @Query('isVisible') isVisible?: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page = 1,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit = 20,
  ) {
    return this.productsService.findAll({
      search: search ?? name,
      brand,
      isAvailable: this.parseBooleanFilter('isAvailable', isAvailable),
      isVisible: this.parseBooleanFilter('isVisible', isVisible),
      page,
      limit,
    });
  }

  @Get('search')
  search(@Query('name') name = '') {
    return this.productsService.searchProducts(name);
  }

  @Get('storefront')
  findStorefront() {
    return this.productsService.findStorefrontProducts();
  }

  @Get('storefront/:slug')
  findStorefrontOne(@Param('slug') slug: string) {
    return this.productsService.findStorefrontProduct(slug);
  }

  @Get(':slug')
  findOne(@Param('slug') slug: string) {
    return this.productsService.findOneBySlug(slug);
  }

  private parseBooleanFilter(
    name: string,
    value: string | undefined,
  ): boolean | undefined {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    throw new BadRequestException(`${name} must be true or false`);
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

    if (
      !parsedData ||
      typeof parsedData !== 'object' ||
      Array.isArray(parsedData)
    ) {
      throw new BadRequestException('Expected a product update object');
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
