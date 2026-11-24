import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ProductsService } from './products.service.js';
import { CreateProductDto } from './dtos/create-product.dto.js';
import { UpdateProductDto } from './dtos/update-product.dto.js';

@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  public findAll() {
    return this.productsService.findAll();
  }

  @Get(':slug')
  public findOne(@Param('slug') slug: string) {
    return this.productsService.findOne(slug);
  }
  @Post()
  public create(@Body() createProductDto: CreateProductDto) {
    return this.productsService.create(createProductDto);
  }
  @Patch(':slug')
  public update(
    @Param('slug') slug: string,
    @Body() newProduct: UpdateProductDto,
  ) {
    
    return this.productsService.update(slug, newProduct);
  }
}
