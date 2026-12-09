import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { EntityManager } from 'typeorm';
import { DataSource } from 'typeorm';
import { Product } from '../products/entities/product.entity.js';
import {
  InventoryMovement,
  InventoryMovementType,
} from './entities/inventory-movement.entity.js';

interface ChangeStockParams {
  productId: number;
  quantityChange: number;
  type: InventoryMovementType;
  referenceId?: number;
  reason?: string;
}

@Injectable()
export class InventoryService {
  constructor(private readonly dataSource: DataSource) {}

  async getStock() {
    const products = await this.dataSource.getRepository(Product).find({
      select: {
        id: true,
        name: true,
        productNumber: true,
        stockQuantity: true,
        isAvailable: true,
      },
      order: { name: 'ASC' },
    });

    return products.map((product) => ({
      id: product.id,
      name: product.name,
      productNumber: product.productNumber,
      stockQuantity: product.stockQuantity,
      isAvailable: product.isAvailable,
      stockStatus: product.stockQuantity <= 0
        ? 'out_of_stock'
        : product.stockQuantity <= 10
          ? 'low_stock'
          : 'in_stock',
    }));
  }

  async getMovements(productId?: number, page = 1, limit = 20) {
    const safePage = Number.isSafeInteger(page) && page > 0 ? page : 1;
    const safeLimit = Number.isSafeInteger(limit) && limit >= 1 && limit <= 100
      ? limit
      : 20;
    const repository = this.dataSource.getRepository(InventoryMovement);
    const where = productId ? { productId } : {};
    const [data, total] = await repository.findAndCount({
      where,
      relations: { product: true },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });

    return {
      data,
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async adjust(productId: number, quantityChange: number, reason?: string) {
    return this.dataSource.transaction(async (manager) => {
      const movement = await this.changeStock(manager, {
        productId,
        quantityChange,
        type: InventoryMovementType.MANUAL_ADJUSTMENT,
        reason,
      });
      return {
        ...movement,
        reason: reason?.trim() || null,
      };
    });
  }

  async changeStock(manager: EntityManager, params: ChangeStockParams) {
    const { productId, quantityChange, type, referenceId, reason } = params;

    if (!Number.isInteger(quantityChange) || quantityChange === 0) {
      throw new BadRequestException(
        'Quantity change must be a non-zero integer',
      );
    }

    // 1. Get product and lock its database row
    const productRepository = manager.getRepository(Product);

    const product = await productRepository.findOne({
      where: { id: productId },
      lock: { mode: 'pessimistic_write' },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    // 2. Calculate the new stock quantity
    const newStock = product.stockQuantity + quantityChange;

    // 3. Prevent negative stock
    if (newStock < 0) {
      throw new BadRequestException(
        `Insufficient stock for product ${product.name}`,
      );
    }

    // 4. Update product stock
    product.stockQuantity = newStock;
    product.isAvailable = newStock > 0;

    await productRepository.save(product);

    // 5. Record the inventory movement
    const movementRepository = manager.getRepository(InventoryMovement);

    const movement = movementRepository.create({
      product,
      productId,
      quantityChange,
      type,
      referenceId: referenceId ?? null,
      reason: reason?.trim() || null,
    });

    await movementRepository.save(movement);

    return {
      productId,
      previousStock: newStock - quantityChange,
      quantityChange,
      newStock,
    };
  }
}
