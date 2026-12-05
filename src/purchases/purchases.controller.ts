import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { PurchasesService } from './purchases.service.js';
import { CreatePurchaseDto } from './dtos/create-purchase.dto.js';
import { FindPurchasesDto } from './dtos/find-purchases.dto.js';

@Controller('purchases')
export class PurchasesController {
  constructor(private readonly purchasesService: PurchasesService) {}

  @Post()
  @UseInterceptors(
    FileInterceptor('invoice', {
      limits: {
        fileSize: 5 * 1024 * 1024,
      },
      fileFilter: (_req, file, callback) => {
        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];

        if (!allowedTypes.includes(file.mimetype)) {
          return callback(
            new BadRequestException(
              'Only JPEG, PNG and WebP images are allowed.',
            ),
            false,
          );
        }

        callback(null, true);
      },
    }),
  )
  async create(
    @Body('data') data: string,
    @UploadedFile() invoice?: Express.Multer.File,
  ) {
    if (!data) {
      throw new BadRequestException('Purchase data is required.');
    }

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
  findAll(@Query() dto: FindPurchasesDto) {
    return this.purchasesService.findAll(dto);
  }

  @Get(':id')
  findOne(@Param('purchaseNumber',ParseIntPipe) id: number) {
    return this.purchasesService.findOne(id);
  }
}
