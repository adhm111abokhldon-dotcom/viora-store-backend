import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { DataSource, EntityManager } from 'typeorm';

import { firstInstantOfDate, shiftDate } from '../common/date-range.js';
import { Order } from './entities/order.entity.js';
import { OrderItem } from './entities/order-item.entity.js';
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

  private money(amount: number) {
    return this.financeService.fromCents(this.financeService.toCents(amount));
  }

  private async findAd(manager: EntityManager, id: number) {
    const ad = await manager.getRepository(Ad).findOneBy({ id });
    if (!ad) throw new NotFoundException('Ad not found');
    return ad;
  }

  async create(dto: CreateOrderDto) {
    return this.dataSource.transaction(async (manager) => {
      const orders = manager.getRepository(Order);
      const order = orders.create({
        orderNumber: null,
        orderId: dto.orderId,
        customerName: dto.customerName,
        phone: dto.phone,
        address: dto.address,
        totalAmount: '0.00',
        deliveryCost: this.money(dto.deliveryCost ?? 4),
        deliveryCharged: this.money(dto.deliveryCharged ?? 0),
        status: OrderStatus.PENDING,
        isPaymentReceived: false,
        ad:
          dto.adId === undefined ? null : await this.findAd(manager, dto.adId),
        deliveredAt: null,
      });
      await orders.save(order);
      order.orderNumber = `ORD-${order.id}`;
      await this.replaceItems(
        manager,
        order,
        [],
        dto.items,
        InventoryMovementType.ORDER,
      );
      await this.saveTotal(manager, order);
      return this.reload(manager, order.id);
    });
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

    const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
    if (query.from) {
      queryBuilder.andWhere('order.createdAt >= :from', {
        from: dateOnly.test(query.from)
          ? firstInstantOfDate(query.from)
          : new Date(query.from),
      });
    }
    if (query.to) {
      if (dateOnly.test(query.to)) {
        queryBuilder.andWhere('order.createdAt < :to', {
          to: firstInstantOfDate(shiftDate(query.to, 1)),
        });
      } else {
        queryBuilder.andWhere('order.createdAt <= :to', {
          to: new Date(query.to),
        });
      }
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

    queryBuilder
      .orderBy('order.createdAt', 'DESC')
      .addOrderBy('order.id', 'DESC');

    queryBuilder.skip(skip).take(limit);

    const [data, total] = await queryBuilder.getManyAndCount();

    return {
      data,
      dateBasis: 'createdAt',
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

  deliver(id: number) {
    return this.update(id, { status: OrderStatus.DELIVERED });
  }

  cancel(id: number) {
    return this.update(id, { status: OrderStatus.CANCELLED });
  }

  async update(id: number, dto: UpdateOrderDto) {
    const edits = Object.entries(dto).filter(
      ([key, value]) => key !== 'status' && value !== undefined,
    );
    if (dto.status !== undefined && edits.length) {
      throw new BadRequestException(
        'Send status separately from other order changes',
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const orders = manager.getRepository(Order);
      const order = await orders.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('Order not found');

      if (dto.status !== undefined) {
        await this.transition(manager, order, dto.status);
      } else if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Cancelled orders cannot be modified');
      } else if (order.status === OrderStatus.DELIVERED) {
        if (edits.length !== 1 || dto.isPaymentReceived === undefined) {
          throw new BadRequestException(
            'Delivered orders can only have isPaymentReceived updated',
          );
        }
        await orders.update(id, { isPaymentReceived: dto.isPaymentReceived });
      } else {
        for (const field of [
          'customerName',
          'phone',
          'orderId',
          'address',
        ] as const) {
          if (dto[field] !== undefined) order[field] = dto[field];
        }
        if (dto.deliveryCost !== undefined)
          order.deliveryCost = this.money(dto.deliveryCost);
        if (dto.deliveryCharged !== undefined)
          order.deliveryCharged = this.money(dto.deliveryCharged);
        if (dto.isPaymentReceived !== undefined)
          order.isPaymentReceived = dto.isPaymentReceived;
        if (dto.adId !== undefined)
          order.ad = await this.findAd(manager, dto.adId);

        if (dto.items !== undefined) {
          const oldItems = await this.readItems(manager, id);
          await this.replaceItems(
            manager,
            order,
            oldItems,
            dto.items,
            InventoryMovementType.ORDER_UPDATE,
          );
        }
        if (
          dto.items !== undefined ||
          dto.deliveryCharged !== undefined ||
          dto.deliveryCost !== undefined
        ) {
          await this.saveTotal(manager, order);
        } else {
          await orders.save(order);
        }
      }
      return this.reload(manager, id);
    });
  }

  private async transition(
    manager: EntityManager,
    order: Order,
    status: OrderStatus,
  ) {
    if (status === OrderStatus.CANCELLED && order.status === status) return;
    if (
      order.status !== OrderStatus.PENDING ||
      status === OrderStatus.PENDING
    ) {
      throw new BadRequestException(
        `Cannot change order status from ${order.status} to ${status}`,
      );
    }
    if (status === OrderStatus.DELIVERED) {
      order.deliveredAt ??= new Date();
    } else {
      const items = await this.readItems(manager, order.id);
      const products = await this.inventoryService.lockProducts(
        manager,
        items.map((i) => i.productId),
      );
      for (const item of items) {
        await this.inventoryService.changeStock(
          manager,
          {
            productId: item.productId,
            quantityChange: item.quantity,
            type: InventoryMovementType.ORDER_CANCEL,
            referenceId: order.id,
          },
          products.get(item.productId),
        );
      }
    }
    order.status = status;
    await manager.getRepository(Order).save(order);
  }

  private async replaceItems(
    manager: EntityManager,
    order: Order,
    previous: OrderItem[],
    input: NormalizedItem[],
    type: InventoryMovementType.ORDER | InventoryMovementType.ORDER_UPDATE,
  ) {
    const repo = manager.getRepository(OrderItem);
    const items = this.normalizeItems(input);
    const old = new Map(previous.map((item) => [item.productId, item]));
    if (old.size !== previous.length) {
      throw new BadRequestException(
        'Order contains duplicate product lines and requires review',
      );
    }
    const next = new Map(items.map((item) => [item.productId, item]));
    const products = await this.inventoryService.lockProducts(manager, [
      ...old.keys(),
      ...next.keys(),
    ]);
    for (const [productId, product] of products) {
      const delta =
        (old.get(productId)?.quantity ?? 0) -
        (next.get(productId)?.quantity ?? 0);
      if (delta < 0 && !product.isAvailable) {
        throw new BadRequestException(
          `Product ${product.name} is unavailable for additional units`,
        );
      }
      if (delta) {
        await this.inventoryService.changeStock(
          manager,
          {
            productId,
            quantityChange: delta,
            type,
            referenceId: order.id,
          },
          product,
        );
      }
    }

    // This relation is written explicitly. Never save an old collection on the parent.
    const removed = previous.filter((item) => !next.has(item.productId));
    if (removed.length) await repo.delete(removed.map((item) => item.id));
    await repo.save(
      items.map((item) => {
        const product = products.get(item.productId)!;
        const row =
          old.get(item.productId) ??
          repo.create({
            order,
            productId: product.id,
            productName: product.name,
            unitCost: product.costPrice,
          });
        row.quantity = item.quantity;
        row.unitSalePrice = this.money(item.unitSalePrice);
        return row;
      }),
    );
  }

  private readItems(manager: EntityManager, id: number) {
    return manager.getRepository(OrderItem).find({
      where: { order: { id } },
      order: { productId: 'ASC' },
    });
  }

  private async saveTotal(manager: EntityManager, order: Order) {
    const items = await this.readItems(manager, order.id);
    const totals = this.financeService.calculateOrderFinancials(
      items,
      order.deliveryCharged,
      order.deliveryCost,
    );
    order.totalAmount = this.financeService.fromCents(totals.totalRevenueCents);
    await manager.getRepository(Order).save(order);
  }

  private reload(manager: EntityManager, id: number) {
    return manager.getRepository(Order).findOneOrFail({
      where: { id },
      relations: { items: true, ad: true },
    });
  }
}
