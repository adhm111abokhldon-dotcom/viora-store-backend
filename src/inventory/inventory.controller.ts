import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { InventoryService } from './inventory.service.js';
import { CreateInventoryDto } from './dto/create-inventory.dto.js';

@Controller("inventory")
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}
  @Get()
  index() {
    return this.inventoryService.getStock();
  }

  @Get('summary')
  summary() {
    return this.inventoryService.getSummary();
  }

  @Get('movements')
  movements(
    @Query('productId') productId?: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page = 1,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit = 20,
  ) {
    let parsedProductId: number | undefined;
    if (productId !== undefined) {
      parsedProductId = Number(productId);
      if (!Number.isSafeInteger(parsedProductId) || parsedProductId < 1) {
        throw new BadRequestException('productId must be a positive integer');
      }
    }
    return this.inventoryService.getMovements(parsedProductId, page, limit);
  }

  @Post('adjust')
  adjust(@Body() dto: CreateInventoryDto) {
    if (dto.quantityChange === 0) {
      throw new BadRequestException('quantityChange must not be zero');
    }
    return this.inventoryService.adjust(
      dto.productId,
      dto.quantityChange,
      dto.reason,
    );
  }
}
