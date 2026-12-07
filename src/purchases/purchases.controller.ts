import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  Delete,
  BadRequestException,
  UploadedFile,
  Patch,
} from '@nestjs/common';

import { PurchasesService } from './purchases.service.js';
import { CreatePurchaseDto } from './dtos/create-purchase.dto.js';
import { FindPurchasesDto } from './dtos/find-purchases.dto.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

@Controller('purchases')
export class PurchasesController {
  constructor(private readonly purchasesService: PurchasesService) {}

  @Post()
 async create(
    @Body('data') data: string,
    @UploadedFile() invoice?: Express.Multer.File,
  ) {
    let parsedData: unknown;

    try {
      parsedData = JSON.parse(data);
    } catch {
      throw new BadRequestException('Invalid purchase data JSON.');
    }

    const dto = plainToInstance(CreatePurchaseDto, parsedData);

    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
    });

    if (errors.length > 0) {
      throw new BadRequestException(errors);
    }

    return this.purchasesService.create(dto, invoice);
  }

  @Get()
  findAll(@Query() query: FindPurchasesDto) {
    return this.purchasesService.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id') id: number) {
    return this.purchasesService.findOne(id);
  }

  @Patch(':id')
  async update(
    @Param('id') id: number,
    @Body() dto: CreatePurchaseDto,
  ) {
    return this.purchasesService.edit(id, dto);
  }

  @Delete(':id')
  async remove(@Param('id') id: number) {
    return this.purchasesService.delete(id);
  }
}
