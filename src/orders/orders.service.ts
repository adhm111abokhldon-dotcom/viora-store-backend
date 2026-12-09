import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';

import { DataSource, EntityManager } from 'typeorm';

import { Order } from './entities/order.entity.js';
import { OrderItem } from './entities/order-item.entity.js';
import { Product } from '../products/entities/product.entity.js';
import { Ad } from '../ads/entities/ad.entity.js';

import { InventoryService } from '../inventory/inventory.service.js';
import { InventoryMovementType } from '../inventory/entities/inventory-movement.entity.js';
import { FinanceService } from '../finance/finance.service.js';

import { CreateOrderDto } from './dto/create-order.dto.js';
import { UpdateOrderDto } from './dto/update-order.dto.js';
import { FindOrdersDto } from './dto/find-orders.dto.js';
import { OrderStatus } from './enums/order-status.enum.js';

interface NormalizedItem {
  productId: number;
  quantity: number;
  unitSalePrice: number;
}

interface OrderItemSnapshot {
  productId: number;
  productName: string;
  quantity: number;
  unitCost: string;
  unitSalePrice: string;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly inventoryService: InventoryService,
    private readonly financeService: FinanceService,
  ) {}

  private normalizeItems(items: NormalizedItem[]): NormalizedItem[] {
    if (!items || items.length === 0) {
      throw new BadRequestException('Order must contain at least one product');
    }

    const quantities = new Map<number, NormalizedItem>();

    for (const item of items) {
      if (
        !Number.isInteger(item.productId) ||
        item.productId <= 0 ||
        !Number.isInteger(item.quantity) ||
        item.quantity <= 0 ||
        !Number.isFinite(item.unitSalePrice) ||
        item.unitSalePrice < 0
      ) {
        throw new BadRequestException(
          'Invalid product, quantity or sale price',
        );
      }

      const existing = quantities.get(item.productId);

      if (existing) {
        if (existing.unitSalePrice !== item.unitSalePrice) {
          throw new BadRequestException(
            'Duplicate products must have the same sale price',
          );
        }

        existing.quantity += item.quantity;
      } else {
        quantities.set(item.productId, { ...item });
      }
    }

    return Array.from(quantities.values()).sort(
      (a, b) => a.productId - b.productId,
    );
  }

  async create(dto: CreateOrderDto) {
    const createdOrder = await this.dataSource.transaction(async (manager) => {
      const orderRepository = manager.getRepository(Order);
      const itemRepository = manager.getRepository(OrderItem);
      const productRepository = manager.getRepository(Product);
      const adRepository = manager.getRepository(Ad);

      const items = this.normalizeItems(dto.items);

      let ad: Ad | null = null;

      if (dto.adId !== undefined) {
        ad = await adRepository.findOneBy({ id: dto.adId });

        if (!ad) {
          throw new NotFoundException('Ad not found');
        }
      }

      const orderItemsData: OrderItemSnapshot[] = [];

      for (const item of items) {
        const product = await productRepository.findOne({
          where: { id: item.productId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!product) {
          throw new NotFoundException(`Product ${item.productId} not found`);
        }

        if (!product.isAvailable) {
          throw new BadRequestException(
            `Product ${product.name} is unavailable`,
          );
        }

        orderItemsData.push({
          productId: product.id,
          productName: product.name,
          quantity: item.quantity,
          unitCost: product.costPrice,
          unitSalePrice: this.financeService.fromCents(
            this.financeService.toCents(item.unitSalePrice),
          ),
        });
      }

      const financials = this.financeService.calculateOrderFinancials(
        orderItemsData.map((it) => ({
          unitSalePrice: it.unitSalePrice,
          quantity: it.quantity,
          unitCost: it.unitCost,
        })),
        dto.deliveryCharged ?? 0,
        dto.deliveryCost ?? 4,
      );

      const order = orderRepository.create({
        orderNumber: null,
        orderId: dto.orderId,
        customerName: dto.customerName,
        phone: dto.phone,
        address: dto.address,
        totalAmount: this.financeService.fromCents(
          financials.productSalesCents + financials.deliveryChargedCents,
        ),
        deliveryCost: this.financeService.fromCents(
          financials.deliveryCostCents,
        ),
        deliveryCharged: this.financeService.fromCents(
          financials.deliveryChargedCents,
        ),
        status: OrderStatus.PENDING,
        isPaymentReceived: false,
        ad,
        deliveredAt: null,
      });

      await orderRepository.save(order);

      order.orderNumber = `ORD-${order.id}`;

      await orderRepository.save(order);

      for (const item of items) {
        await this.inventoryService.changeStock(manager, {
          productId: item.productId,
          quantityChange: -item.quantity,
          type: InventoryMovementType.ORDER,
          referenceId: order.id,
        });
      }

      const orderItems: OrderItem[] = [];

      for (let i = 0; i < items.length; i++) {
        const snapshot = orderItemsData[i];

        const orderItem = manager.create(OrderItem, {
          order,
          productId: snapshot.productId,
          productName: snapshot.productName,
          quantity: snapshot.quantity,
          unitCost: snapshot.unitCost,
          unitSalePrice: snapshot.unitSalePrice,
        });

        orderItems.push(orderItem);
      }

      await itemRepository.save(orderItems);

      return orderRepository.findOne({
        where: { id: order.id },
        relations: {
          items: true,
          ad: true,
        },
      });
    });

    if (!createdOrder) {
      throw new InternalServerErrorException(
        'The order was saved but could not be reloaded',
      );
    }

    return createdOrder;
  }

  async findAll(query: FindOrdersDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    const skip = (page - 1) * limit;

    const queryBuilder = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order');

    queryBuilder
      .leftJoinAndSelect('order.items', 'item')
      .leftJoinAndSelect('order.ad', 'ad');

    if (query.status) {
      queryBuilder.andWhere('order.status = :status', {
        status: query.status,
      });
    }

    if (query.search?.trim()) {
      queryBuilder.andWhere(
        `(
        order.customerName ILIKE :search
        OR order.phone ILIKE :search
        OR order.orderNumber ILIKE :search
         OR order.orderId ILIKE :search
      )`,
        {
          search: `%${query.search.trim()}%`,
        },
      );
    }

    if (query.from) {
      queryBuilder.andWhere('order.createdAt >= :from', {
        from: query.from,
      });
    }

    if (query.to) {
      const to = /^\d{4}-\d{2}-\d{2}$/.test(query.to)
        ? `${query.to}T23:59:59.999Z`
        : query.to;
      queryBuilder.andWhere('order.createdAt <= :to', { to });
    }

    if (query.adId !== undefined) {
      queryBuilder.andWhere('ad.id = :adId', {
        adId: query.adId,
      });
    }

    if (query.isPaymentReceived !== undefined) {
      queryBuilder.andWhere('order.isPaymentReceived = :isPaymentReceived', {
        isPaymentReceived: query.isPaymentReceived,
      });
    }

    queryBuilder.orderBy('order.createdAt', 'DESC');

    queryBuilder.skip(skip).take(limit);

    const [data, total] = await queryBuilder.getManyAndCount();

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: number) {
    const order = await this.dataSource.getRepository(Order).findOne({
      where: { id },
      relations: {
        items: true,
        ad: true,
      },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    return order;
  }

  async deliver(id: number) {
    await this.dataSource.transaction(async (manager) => {
      const orderRepository = manager.getRepository(Order);

      const order = await orderRepository
        .createQueryBuilder('o')
        .leftJoinAndSelect('o.items', 'items')
        .where('o.id = :id', { id })
        .setLock('pessimistic_write')
        .getOne();

      if (!order) {
        throw new NotFoundException(`Order with id ${id} not found`);
      }

      if (order.status !== OrderStatus.PENDING) {
        throw new BadRequestException(
          `Only Pending orders can be delivered. Current status: ${order.status}`,
        );
      }

      order.status = OrderStatus.DELIVERED;
      order.deliveredAt = new Date();

      await orderRepository.save(order);
    });

    return this.findOne(id);
  }

  async cancel(id: number) {
    await this.dataSource.transaction(async (manager) => {
      const orderRepository = manager.getRepository(Order);

      const order = await orderRepository
        .createQueryBuilder('o')
        .leftJoinAndSelect('o.items', 'items')
        .where('o.id = :id', { id })
        .setLock('pessimistic_write')
        .getOne();

      if (!order) {
        throw new NotFoundException(`Order with id ${id} not found`);
      }

      if (order.status === OrderStatus.CANCELLED) {
        return;
      }

      if (order.status !== OrderStatus.PENDING) {
        throw new BadRequestException(
          `Only Pending orders can be cancelled. Current status: ${String(order.status)}`,
        );
      }

      for (const item of order.items) {
        if (!item.productId) {
          throw new BadRequestException(
            'Cannot restore stock for a missing product',
          );
        }

        await this.inventoryService.changeStock(manager, {
          productId: item.productId,
          quantityChange: item.quantity,
          type: InventoryMovementType.ORDER_CANCEL,
          referenceId: order.id,
        });
      }

      order.status = OrderStatus.CANCELLED;

      await orderRepository.save(order);
    });

    return this.findOne(id);
  }

  async update(id: number, dto: UpdateOrderDto) {
    await this.dataSource.transaction(async (manager) => {
      const orderRepository = manager.getRepository(Order);
      const itemRepository = manager.getRepository(OrderItem);
      const productRepository = manager.getRepository(Product);
      const adRepository = manager.getRepository(Ad);

      const order = await orderRepository
        .createQueryBuilder('o')
        .leftJoinAndSelect('o.items', 'items')
        .leftJoinAndSelect('o.ad', 'ad')
        .where('o.id = :id', { id })
        .setLock('pessimistic_write', undefined, ['o'])
        .getOne();

      if (!order) {
        throw new NotFoundException(`Order with id ${id} not found`);
      }

      if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Cancelled orders cannot be modified');
      }

      const hasEditableFields =
        dto.customerName !== undefined ||
        dto.phone !== undefined ||
        dto.address !== undefined ||
        dto.deliveryCost !== undefined ||
        dto.deliveryCharged !== undefined ||
        dto.adId !== undefined ||
        dto.items !== undefined ||
        dto.isPaymentReceived !== undefined;

      if (order.status === OrderStatus.DELIVERED) {
        if (!hasEditableFields) {
          return;
        }

        const onlyPaymentChange =
          dto.isPaymentReceived !== undefined &&
          dto.customerName === undefined &&
          dto.phone === undefined &&
          dto.address === undefined &&
          dto.deliveryCost === undefined &&
          dto.deliveryCharged === undefined &&
          dto.adId === undefined &&
          dto.items === undefined &&
          dto.status === undefined;

        if (!onlyPaymentChange) {
          throw new BadRequestException(
            'Delivered orders can only have isPaymentReceived updated',
          );
        }

        order.isPaymentReceived = dto.isPaymentReceived ?? false;
        await orderRepository.save(order);
        return;
      }

      if (dto.status !== undefined) {
        if (dto.status === OrderStatus.CANCELLED) {
          if (order.status !== OrderStatus.PENDING) {
            throw new BadRequestException(
              `Only Pending orders can be cancelled. Current status: ${String(order.status)}`,
            );
          }
          await this.cancelOrder(manager, order, order.items);
          return;
        }

        if (dto.status === OrderStatus.DELIVERED) {
          if (order.status !== OrderStatus.PENDING) {
            throw new BadRequestException(
              `Only Pending orders can be delivered. Current status: ${String(order.status)}`,
            );
          }
          order.status = OrderStatus.DELIVERED;
          order.deliveredAt = new Date();
          await orderRepository.save(order);
          return;
        }

        throw new BadRequestException(
          `Invalid status transition from Pending to ${dto.status}`,
        );
      }

      if (dto.customerName !== undefined) {
        order.customerName = dto.customerName;
      }
      if (dto.phone !== undefined) {
        order.phone = dto.phone;
      }
      if (dto.address !== undefined) {
        order.address = dto.address;
      }
      if (dto.orderId !== undefined) {
        order.orderId = dto.orderId;
      }
      if (dto.deliveryCost !== undefined) {
        order.deliveryCost = this.financeService.fromCents(
          this.financeService.toCents(dto.deliveryCost),
        );
      }
      if (dto.deliveryCharged !== undefined) {
        order.deliveryCharged = this.financeService.fromCents(
          this.financeService.toCents(dto.deliveryCharged),
        );
      }
      if (dto.isPaymentReceived !== undefined) {
        order.isPaymentReceived = dto.isPaymentReceived ?? false;
      }

      if (dto.adId !== undefined) {
        const ad = await adRepository.findOneBy({
          id: dto.adId,
        });

        if (!ad) {
          throw new NotFoundException('Ad not found');
        }

        order.ad = ad;
      }

      let currentItems = order.items;

      if (dto.items !== undefined) {
        const newItems = this.normalizeItems(dto.items);

        const oldQuantities = new Map<number, number>();

        for (const item of order.items) {
          oldQuantities.set(
            item.productId,
            (oldQuantities.get(item.productId) ?? 0) + item.quantity,
          );
        }

        const existingItemsMap = new Map(
          order.items.map((item) => [item.productId, item]),
        );

        const newQuantities = new Map(
          newItems.map((item) => [item.productId, item.quantity]),
        );

        const productIds = Array.from(
          new Set([...oldQuantities.keys(), ...newQuantities.keys()]),
        ).sort((a, b) => a - b);

        const products = new Map<number, Product>();

        for (const productId of newQuantities.keys()) {
          const product = await productRepository.findOneBy({
            id: productId,
          });

          if (!product) {
            throw new NotFoundException(`Product ${productId} not found`);
          }

          if (!product.isAvailable) {
            throw new BadRequestException(
              `Product ${product.name} is unavailable`,
            );
          }

          products.set(productId, product);
        }

        for (const productId of productIds) {
          const oldQuantity = oldQuantities.get(productId) ?? 0;
          const newQuantity = newQuantities.get(productId) ?? 0;
          const stockChange = oldQuantity - newQuantity;

          if (stockChange !== 0) {
            await this.inventoryService.changeStock(manager, {
              productId,
              quantityChange: stockChange,
              type: InventoryMovementType.ORDER_UPDATE,
              referenceId: order.id,
            });
          }
        }

        const itemsToSave: OrderItem[] = [];

        for (const item of newItems) {
          const existingItem = existingItemsMap.get(item.productId);

          if (existingItem) {
            existingItem.quantity = item.quantity;
            existingItem.unitSalePrice = this.financeService.fromCents(
              this.financeService.toCents(item.unitSalePrice),
            );
            itemsToSave.push(existingItem);
          } else {
            const product = products.get(item.productId)!;

            itemsToSave.push(
              itemRepository.create({
                order,
                productId: product.id,
                productName: product.name,
                quantity: item.quantity,
                unitCost: product.costPrice,
                unitSalePrice: this.financeService.fromCents(
                  this.financeService.toCents(item.unitSalePrice),
                ),
              }),
            );
          }
        }

        const itemsToRemove = order.items.filter(
          (item) => !newQuantities.has(item.productId),
        );

        if (itemsToRemove.length > 0) {
          await itemRepository.remove(itemsToRemove);
        }

        await itemRepository.save(itemsToSave);
        currentItems = itemsToSave;
      }

      if (
        dto.items !== undefined ||
        dto.deliveryCost !== undefined ||
        dto.deliveryCharged !== undefined
      ) {
        const financials = this.financeService.calculateOrderFinancials(
          currentItems.map((it) => ({
            unitSalePrice: it.unitSalePrice,
            quantity: it.quantity,
            unitCost: it.unitCost,
          })),
          order.deliveryCharged,
          order.deliveryCost,
        );

        order.totalAmount = this.financeService.fromCents(
          financials.productSalesCents + financials.deliveryChargedCents,
        );
      }

      await orderRepository.save(order);
    });

    return this.findOne(id);
  }

  private async cancelOrder(
    manager: EntityManager,
    order: Order,
    items: OrderItem[],
  ) {
    if (order.status === OrderStatus.CANCELLED) {
      return;
    }

    for (const item of items) {
      if (!item.productId) {
        throw new BadRequestException(
          'Cannot restore stock for a missing product',
        );
      }

      await this.inventoryService.changeStock(manager, {
        productId: item.productId,
        quantityChange: item.quantity,
        type: InventoryMovementType.ORDER_CANCEL,
        referenceId: order.id,
      });
    }

    order.status = OrderStatus.CANCELLED;

    await manager.getRepository(Order).save(order);
  }
}
