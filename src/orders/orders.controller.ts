import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Headers,
  Get,
  Post,
  Body,
  Patch,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';

import { OrdersService } from './orders.service.js';
import { timingSafeEqual } from 'node:crypto';
import { CompleteLegacyOrderDto } from './dto/complete-legacy-order.dto.js';
import { CreateOrderDto } from './dto/create-order.dto.js';
import { UpdateOrderDto } from './dto/update-order.dto.js';
import { FindOrdersDto } from './dto/find-orders.dto.js';

@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  create(@Body() createOrderDto: CreateOrderDto) {
    return this.ordersService.create(createOrderDto);
  }

  @Get()
  findAll(@Query() query: FindOrdersDto) {
    return this.ordersService.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.ordersService.findOne(id);
  }

  @Delete(':id')
  archive(
    @Param('id', ParseIntPipe) id: number,
    @Body() body?: Record<string, unknown>,
  ) {
    this.ensureNoEdits(body);
    return this.ordersService.archive(id, false);
  }

  @Patch(':id/restore')
  restore(
    @Param('id', ParseIntPipe) id: number,
    @Body() body?: Record<string, unknown>,
  ) {
    this.ensureNoEdits(body);
    return this.ordersService.archive(id, true);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateOrderDto: UpdateOrderDto,
  ) {
    return this.ordersService.update(id, updateOrderDto);
  }

  @Patch(':id/legacy-details')
  completeLegacy(
    @Param('id', ParseIntPipe) id: number,
    @Headers('x-legacy-admin-token') token: string | undefined,
    @Body() dto: CompleteLegacyOrderDto,
  ) {
    const secret = Buffer.from(process.env.LEGACY_ADMIN_TOKEN ?? '');
    const supplied = Buffer.from(token ?? '');
    if (
      !secret.length ||
      supplied.length !== secret.length ||
      !timingSafeEqual(secret, supplied)
    ) {
      throw new ForbiddenException('Legacy admin access required');
    }
    return this.ordersService.completeLegacy(id, dto);
  }

  private ensureNoEdits(body?: Record<string, unknown>) {
    if (body && Object.keys(body).length)
      throw new BadRequestException(
        'Send order changes separately from this action',
      );
  }

  @Patch(':id/deliver')
  deliver(
    @Param('id', ParseIntPipe) id: number,
    @Body() body?: Record<string, unknown>,
  ) {
    this.ensureNoEdits(body);
    return this.ordersService.deliver(id);
  }

  @Patch(':id/cancel')
  cancel(
    @Param('id', ParseIntPipe) id: number,
    @Body() body?: Record<string, unknown>,
  ) {
    this.ensureNoEdits(body);
    return this.ordersService.cancel(id);
  }
}
