import type { OrdersResponseDto } from './dto/orders-response.dto.js';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { DataSource, EntityManager } from 'typeorm';

import { firstInstantOfDate, shiftDate } from '../common/date-range.js';
import { firstImages } from '../products/first-images.js';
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

  async findAll(query: FindOrdersDto): Promise<OrdersResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;

    const skip = (page - 1) * limit;

    const queryBuilder = this.dataSource
      .getRepository(Order)
      .createQueryBuilder('order')
      .leftJoinAndSelect('order.ad', 'ad');

    if (query.search?.trim()) {
      queryBuilder.andWhere(
        `(
        order.customerName ILIKE :search
        OR order.phone ILIKE :search
        OR order.address ILIKE :search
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

    // Clone before joining items so each order contributes exactly once.
    const totals = queryBuilder
      .clone()
      .select('order.isPaymentReceived', 'received')
      .addSelect('COUNT(*)', 'count')
      .addSelect(
        'CASE WHEN COUNT(order.totalAmount) = COUNT(*) THEN SUM(order.totalAmount) END',
        'amount',
      )
      .addSelect(
        'CASE WHEN COUNT(order.deliveryCost) = COUNT(*) THEN SUM(order.deliveryCost) END',
        'deliveryCostTotal',
      )
      .andWhere('order.status = :delivered', {
        delivered: OrderStatus.DELIVERED,
      })
      .andWhere('order.isPaymentReceived IS NOT NULL')
      .groupBy('order.isPaymentReceived');

    queryBuilder.leftJoinAndSelect('order.items', 'item');

    if (query.status) {
      queryBuilder.andWhere('order.status = :status', {
        status: query.status,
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

    const [[data, total], rows] = await Promise.all([
      queryBuilder.getManyAndCount(),
      totals.getRawMany<{
        received: boolean;
        count: string;
        amount: string | null;
        deliveryCostTotal: string | null;
      }>(),
    ]);
    const collections: OrdersResponseDto['collections'] = {
      collected: { count: 0, amount: '0.00', deliveryCostTotal: '0.00' },
      uncollected: { count: 0, amount: '0.00', deliveryCostTotal: '0.00' },
    };
    for (const row of rows) {
      collections[row.received ? 'collected' : 'uncollected'] = {
        count: Number(row.count),
        amount: row.amount,
        deliveryCostTotal: row.deliveryCostTotal,
      };
    }

    return {
      data: await this.withImages(data),
      collections,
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

    return (await this.withImages([order]))[0];
  }

  private async withImages(orders: Order[], manager = this.dataSource.manager) {
    const ids = [
      ...new Set(
        orders
          .flatMap((order) => order.items.map((item) => item.productId))
          .filter(Number.isInteger),
      ),
    ];
    const urls = await firstImages(manager, ids);
    for (const order of orders) {
      order.items.sort((a, b) => a.id - b.id);
      for (const item of order.items) {
        item.productImageUrl = urls.get(item.productId) ?? null;
      }
    }
    return orders;
  }

  async archive(id: number, restore: boolean) {
    return this.dataSource.transaction(async (manager) => {
      const orders = manager.getRepository(Order);
      const order = await orders.findOne({
        where: { id },
        withDeleted: true,
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('Order not found');
      if (order.status !== OrderStatus.CANCELLED) {
        throw new BadRequestException(
          'Only cancelled orders can be deleted or restored',
        );
      }
      if (restore && order.deletedAt) await orders.restore(id);
      if (!restore && !order.deletedAt) await orders.softDelete(id);
      return { id, deleted: !restore };
    });
  }

  deliver(id: number) {
    return this.update(id, { status: OrderStatus.DELIVERED });
  }

  cancel(id: number, reason?: string) {
    return this.applyUpdate(id, { status: OrderStatus.CANCELLED }, { reason });
  }

  update(id: number, dto: UpdateOrderDto) {
    return this.applyUpdate(id, dto);
  }

  private async applyUpdate(
    id: number,
    dto: UpdateOrderDto,
    cancellation?: { reason?: string },
  ) {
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

      if (
        order.status === OrderStatus.DELIVERED &&
        dto.status !== undefined &&
        !cancellation
      ) {
        throw new BadRequestException(
          'Use the cancellation action for delivered orders',
        );
      }
      if (dto.status !== undefined) {
        await this.transition(manager, order, dto.status, cancellation?.reason);
      } else if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Cancelled orders cannot be modified');
      } else if (order.status === OrderStatus.DELIVERED) {
        const paymentOnly =
          edits.length === 1 && dto.isPaymentReceived !== undefined;
        if (
          !paymentOnly &&
          (!edits.length ||
            edits.some(
              ([key]) =>
                ![
                  'customerName',
                  'phone',
                  'address',
                  'orderId',
                  'adId',
                ].includes(key),
            ))
        ) {
          throw new BadRequestException(
            'Edit delivered order details or send payment separately',
          );
        }
        // Preserve historical timestamps and never save items or financial fields.
        await orders.update(id, {
          orderId: dto.orderId,
          ad:
            dto.adId == null ? dto.adId : await this.findAd(manager, dto.adId),
          customerName: dto.customerName,
          phone: dto.phone,
          address: dto.address,
          isPaymentReceived: dto.isPaymentReceived,
          updatedAt: () => '"updatedAt"',
        });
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
          order.ad =
            dto.adId === null ? null : await this.findAd(manager, dto.adId);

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
          await this.savePending(manager, order);
        }
      }
      return this.reload(manager, id);
    });
  }

  private async transition(
    manager: EntityManager,
    order: Order,
    status: OrderStatus,
    cancellationReason?: string,
  ) {
    if (status === OrderStatus.CANCELLED && order.status === status) return;
    if (
      status === OrderStatus.PENDING ||
      (order.status !== OrderStatus.PENDING &&
        !(
          order.status === OrderStatus.DELIVERED &&
          status === OrderStatus.CANCELLED
        ))
    ) {
      throw new BadRequestException(
        `Cannot change order status from ${order.status} to ${status}`,
      );
    }
    if (status === OrderStatus.DELIVERED) {
      order.deliveredAt ??= new Date();
    } else {
      order.cancelledAt = new Date();
      order.cancellationReason = cancellationReason ?? 'Not specified';
      const items = await this.readItems(manager, order.id);
      const products = await this.inventoryService.lockProducts(
        manager,
        items.map((i) => i.productId),
        true, // Historical returns may credit archived products.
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
    await this.savePending(manager, order);
  }

  private async savePending(manager: EntityManager, order: Order) {
    const orders = manager.getRepository(Order);
    if (!order.legacyMongoId) return orders.save(order);
    return orders.update(order.id, {
      orderId: order.orderId,
      customerName: order.customerName,
      phone: order.phone,
      address: order.address,
      ad: order.ad,
      deliveryCost: order.deliveryCost,
      deliveryCharged: order.deliveryCharged,
      totalAmount: order.totalAmount,
      isPaymentReceived: order.isPaymentReceived,
      updatedAt: () => '"updatedAt"',
    });
  }

  private async reload(manager: EntityManager, id: number) {
    const order = await manager.getRepository(Order).findOneOrFail({
      where: { id },
      relations: { items: true, ad: true },
    });
    return (await this.withImages([order], manager))[0];
  }
}
