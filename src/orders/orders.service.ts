import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { DataSource, EntityManager } from 'typeorm';

import { Order } from './entities/order.entity.js';
import { OrderItem } from './entities/order-item.entity.js';
import { Product } from '../products/entities/product.entity.js';
import { Ad } from '../ads/entities/ad.entity.js';

import { InventoryService } from '../inventory/inventory.service.js';
import { InventoryMovementType } from '../inventory/entities/inventory-movement.entity.js';

import { CreateOrderDto } from './dto/create-order.dto.js';
import { UpdateOrderDto } from './dto/update-order.dto.js';
import { FindOrdersDto } from './dto/find-orders.dto.js';
import { OrderStatus } from './enums/order-status.enum.js';

interface NormalizedItem {
  productId: number;
  quantity: number;
  unitSalePrice: number;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly inventoryService: InventoryService,
  ) {}

  // Combine duplicate product IDs into one item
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
  private toCents(value: string | number): number {
    return Math.round(Number(value) * 100);
  }

  private fromCents(value: number): string {
    return (value / 100).toFixed(2);
  }

  // CREATE ORDER
  async create(dto: CreateOrderDto) {
    return this.dataSource.transaction(async (manager) => {
      const orderRepository = manager.getRepository(Order);
      const itemRepository = manager.getRepository(OrderItem);
      const productRepository = manager.getRepository(Product);
      const adRepository = manager.getRepository(Ad);

      const items = this.normalizeItems(dto.items);

      // Check linked ad
      let ad: Ad | null = null;

      if (dto.adId !== undefined) {
        ad = await adRepository.findOneBy({ id: dto.adId });

        if (!ad) {
          throw new NotFoundException('Ad not found');
        }
      }
      const totalProductsAmount = items.reduce(
        (sum, item) => sum + item.unitSalePrice * item.quantity,
        0,
      );

      // Create order first to get its database ID
      const order = orderRepository.create({
        orderNumber: null,
        orderId: dto.orderId,
        customerName: dto.customerName,
        phone: dto.phone,
        address: dto.address,
        totalAmount: this.fromCents(
          this.toCents(totalProductsAmount - (dto.deliveryCost ?? 4)),
        ),
        deliveryCost: this.fromCents(this.toCents(dto.deliveryCost ?? 4)),
        status: OrderStatus.PENDING,
        isPaymentReceived: false,
        ad,
      });

      await orderRepository.save(order);

      // Generate order number from database ID
      order.orderNumber = `ORD-${order.id}`;

      await orderRepository.save(order);

      const orderItems: OrderItem[] = [];

      for (const item of items) {
        const product = await productRepository.findOneBy({
          id: item.productId,
        });

        if (!product) {
          throw new NotFoundException(`Product ${item.productId} not found`);
        }

        if (!product.isAvailable) {
          throw new BadRequestException(
            `Product ${product.name} is unavailable`,
          );
        }

        // Reserve stock
        await this.inventoryService.changeStock(manager, {
          productId: product.id,
          quantityChange: -item.quantity,
          type: InventoryMovementType.ORDER,
          referenceId: order.id,
        });

        // Save product snapshot inside order item
        const orderItem = itemRepository.create({
          order,
          product,
          productName: product.name,
          quantity: item.quantity,
          unitCost: product.costPrice,
          allocatedProfit: '0.000000',
          unitSalePrice: this.fromCents(this.toCents(item.unitSalePrice)),
        });

        orderItems.push(orderItem);
      }

      await itemRepository.save(orderItems);

      return orderRepository.findOne({
        where: { id: order.id },
        relations: {
          items: { product: true },
          ad: true,
        },
      });
    });
  }

  // GET ALL ORDERS
  async findAll(query: FindOrdersDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    const skip = (page - 1) * limit;

    const queryBuilder = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order');

    queryBuilder
      .leftJoinAndSelect('order.items', 'item')
      .leftJoinAndSelect('item.product', 'product')
      .leftJoinAndSelect('order.ad', 'ad');

    // filter by status
    if (query.status) {
      queryBuilder.andWhere('order.status = :status', {
        status: query.status,
      });
    }

    // Search by name , phone number, order number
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

    // filter by date
    if (query.from) {
      queryBuilder.andWhere('order.createdAt >= :from', {
        from: query.from,
      });
    }

    //
    if (query.to) {
      queryBuilder.andWhere('order.createdAt <= :to', {
        to: query.to,
      });
    }

    // filter by ad
    if (query.adId !== undefined) {
      queryBuilder.andWhere('ad.id = :adId', {
        adId: query.adId,
      });
    }
    // filter by isPaymentReceived
    if (query.isPaymentReceived !== undefined) {
      queryBuilder.andWhere('order.isPaymentReceived = :isPaymentReceived', {
        isPaymentReceived: query.isPaymentReceived,
      });
    }

    //
    queryBuilder.orderBy('order.createdAt', 'DESC');

    // Pagination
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

  // GET ONE ORDER
  async findOne(id: number) {
    const order = await this.dataSource.getRepository(Order).findOne({
      where: { id },
      relations: {
        items: { product: true },
        ad: true,
      },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    return order;
  }

  // UPDATE ORDER
  async update(id: number, dto: UpdateOrderDto) {
    await this.dataSource.transaction(async (manager) => {
      const orderRepository = manager.getRepository(Order);
      const itemRepository = manager.getRepository(OrderItem);
      const productRepository = manager.getRepository(Product);
      const adRepository = manager.getRepository(Ad);

      // Lock order row
      const order = await orderRepository
        .createQueryBuilder('o')
        .leftJoinAndSelect('o.items', 'items')
        .leftJoinAndSelect('items.product', 'product')
        .leftJoinAndSelect('o.ad', 'ad')
        .where('o.id = :id', { id })
        .setLock('pessimistic_write', undefined, ['o'])
        .getOne();

      if (!order) {
        throw new NotFoundException(`Order with id ${id} not found`);
      }

      const editableFields = [
        'customerName',
        'phone',
        'address',
        'deliveryCost',
        'adId',
        'items',
        'isPaymentReceived',
        'orderId',
      ] as const;

      const hasEditableFields = editableFields.some(
        (key) => dto[key] !== undefined,
      );

      // Cancelled orders are permanently read-only
      if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Cancelled orders cannot be modified');
      }

      // Confirmed orders can only be cancelled
      if (order.status === OrderStatus.CONFIRMED) {
        if (dto.status === OrderStatus.CANCELLED && !hasEditableFields) {
          await this.cancelOrder(manager, order, order.items);
          return;
        }

        if (dto.status === OrderStatus.CONFIRMED && !hasEditableFields) {
          throw new BadRequestException('This order is already confirmed');
        }

        throw new BadRequestException('Confirmed orders cannot be edited');
      }

      // Pending order -> Cancelled
      if (dto.status === OrderStatus.CANCELLED) {
        if (hasEditableFields) {
          throw new BadRequestException(
            'Cannot edit an order while cancelling it',
          );
        }

        await this.cancelOrder(manager, order, order.items);
        return;
      }

      // Update customer information
      if (dto.customerName !== undefined) {
        order.customerName = dto.customerName;
      }
      if (dto.isPaymentReceived !== undefined) {
        order.isPaymentReceived = dto.isPaymentReceived;
      }

      if (dto.phone !== undefined) {
        order.phone = dto.phone;
      }
      if (dto.orderId !== undefined) {
        order.orderId = dto.orderId;
      }

      if (dto.address !== undefined) {
        order.address = dto.address;
      }

      if (dto.deliveryCost !== undefined) {
        order.deliveryCost = this.fromCents(this.toCents(dto.deliveryCost));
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

      // Sync order items
      if (dto.items !== undefined) {
        const newItems = this.normalizeItems(dto.items);

        const oldQuantities = new Map<number, number>();

        // Validate existing items and collect old quantities
        for (const item of order.items) {
          if (!item.product) {
            throw new BadRequestException(
              'An existing order product is no longer available',
            );
          }

          oldQuantities.set(
            item.product.id,
            (oldQuantities.get(item.product.id) ?? 0) + item.quantity,
          );
        }

        // Map existing items by product ID
        const existingItemsMap = new Map(
          order.items.map((item) => [item.product!.id, item]),
        );

        const newQuantities = new Map(
          newItems.map((item) => [item.productId, item.quantity]),
        );

        const productIds = Array.from(
          new Set([...oldQuantities.keys(), ...newQuantities.keys()]),
        ).sort((a, b) => a - b);

        const products = new Map<number, Product>();

        // Validate products in the new order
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

        // Adjust stock by the difference only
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

        // Update existing items or create new ones
        currentItems = newItems.map((item) => {
          const existingItem = existingItemsMap.get(item.productId);

          if (existingItem) {
            // Keep the original unitCost snapshot
            existingItem.quantity = item.quantity;

            existingItem.unitSalePrice = this.fromCents(
              this.toCents(item.unitSalePrice),
            );

            return existingItem;
          }

          // New product: take its current cost as a snapshot
          const product = products.get(item.productId)!;

          return itemRepository.create({
            order,
            product,
            productName: product.name,
            quantity: item.quantity,
            unitCost: product.costPrice,
            unitSalePrice: this.fromCents(this.toCents(item.unitSalePrice)),
            allocatedProfit: '0.000000',
          });
        });

        // Remove only items that are no longer in the order
        const itemsToRemove = order.items.filter(
          (item) => !newQuantities.has(item.product!.id),
        );

        if (itemsToRemove.length > 0) {
          await itemRepository.remove(itemsToRemove);
        }

        // Save updated and newly created items
        currentItems = await itemRepository.save(currentItems);
      }

      // Recalculate totalAmount when items or deliveryCost change
      if (dto.items !== undefined || dto.deliveryCost !== undefined) {
        const totalProductsAmount = currentItems.reduce(
          (sum, item) => sum + this.toCents(item.unitSalePrice) * item.quantity,
          0,
        );

        order.totalAmount = this.fromCents(
          totalProductsAmount - this.toCents(order.deliveryCost),
        );
      }

      // Pending -> Confirmed
      if (dto.status === OrderStatus.CONFIRMED) {
        order.status = OrderStatus.CONFIRMED;
        order.confirmedAt = new Date();

        this.allocateOrderProfit(order, currentItems);

        await itemRepository.save(currentItems);
      }

      await orderRepository.save(order);
    });

    return this.findOne(id);
  }
  // CANCEL ORDER
  private async cancelOrder(
    manager: EntityManager,
    order: Order,
    items: OrderItem[],
  ) {
    for (const item of items) {
      if (!item.product) {
        throw new BadRequestException(
          'Cannot restore stock for a missing product',
        );
      }

      await this.inventoryService.changeStock(manager, {
        productId: item.product.id,
        quantityChange: item.quantity,
        type: InventoryMovementType.ORDER_CANCEL,
        referenceId: order.id,
      });
    }

    order.status = OrderStatus.CANCELLED;
    order.isPaymentReceived = false;

    await manager.getRepository(Order).save(order);
  }

  // ALLOCATE ORDER PROFIT ACROSS ALL UNITS
  private allocateOrderProfit(order: Order, items: OrderItem[]) {
    const totalUnits = items.reduce((sum, item) => sum + item.quantity, 0);

    if (totalUnits === 0) {
      throw new BadRequestException('Order has no products');
    }

    const productCosts = items.reduce(
      (sum, item) => sum + this.toCents(item.unitCost) * item.quantity,
      0,
    );

    const profitCents = this.toCents(order.totalAmount) - productCosts;

    // One dollar = 1,000,000 micro-units
    const totalProfitMicros = profitCents * 10_000;

    let allocatedMicros = 0;

    items.forEach((item, index) => {
      let itemProfitMicros: number;

      if (index === items.length - 1) {
        // Give the final rounding remainder to the last item
        itemProfitMicros = totalProfitMicros - allocatedMicros;
      } else {
        itemProfitMicros = Math.round(
          (totalProfitMicros * item.quantity) / totalUnits,
        );
      }

      allocatedMicros += itemProfitMicros;

      item.allocatedProfit = (itemProfitMicros / 1_000_000).toFixed(6);
    });
  }

  // ORDERS MUST NOT BE DELETED by busniss logic its move from pendding to confirmed to cancelled
  //  only when status is pendding the order can be edit
}
