import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';

import { OrdersService } from './orders.service.js';
import { CreateOrderDto } from './dto/create-order.dto.js';
import { UpdateOrderDto } from './dto/update-order.dto.js';
import { FindOrdersDto } from './dto/find-orders.dto.js';
import { OrderStatus } from './enums/order-status.enum.js';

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

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateOrderDto: UpdateOrderDto,
  ) {
    return this.ordersService.update(id, updateOrderDto);
  }
@Patch(':id/confirm')
confirm(@Param('id', ParseIntPipe) id: number) {
  return this.ordersService.update(id, {
    status: OrderStatus.CONFIRMED,
  });
}

@Patch(':id/cancel')
cancel(@Param('id', ParseIntPipe) id: number) {
  return this.ordersService.update(id, {
    status: OrderStatus.CANCELLED,
  });
}
}