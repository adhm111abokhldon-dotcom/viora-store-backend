import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { DataSource, EntityManager } from 'typeorm';
import { firstImages } from '../products/first-images.js';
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

  async getSummary() {
    // Aggregate active products once, independently of page, filters and image count.
    const row = await this.dataSource
      .getRepository(Product)
      .createQueryBuilder('p')
      .select('COUNT(*)', 'products')
      .addSelect('COALESCE(SUM(p.stockQuantity), 0)', 'units')
      .addSelect(
        'COUNT(*) FILTER (WHERE p.stockQuantity BETWEEN 1 AND 10)',
        'low',
      )
      .addSelect('COUNT(*) FILTER (WHERE p.stockQuantity = 0)', 'out')
      .addSelect(
        'COALESCE(SUM(p.costPrice * p.stockQuantity), 0.00)',
        'stockValue',
      )
      .getRawOne<{
        products: string;
        units: string;
        low: string;
        out: string;
        stockValue: string;
      }>();
    if (!row) throw new Error('Missing inventory summary');
    return {
      products: Number(row.products),
      units: Number(row.units),
      lowStock: Number(row.low),
      outOfStock: Number(row.out),
      stockValue: row.stockValue,
    };
  }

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

    const urls = await firstImages(
      this.dataSource,
      products.map((product) => product.id),
    );
    return products.map((product) => ({
      productImageUrl: urls.get(product.id) ?? null,
      id: product.id,
      name: product.name,
      productNumber: product.productNumber,
      stockQuantity: product.stockQuantity,
      isAvailable: product.isAvailable,
      stockStatus:
        product.stockQuantity <= 0
          ? 'out_of_stock'
          : product.stockQuantity <= 10
            ? 'low_stock'
            : 'in_stock',
    }));
  }

  async getMovements(productId?: number, page = 1, limit = 20) {
    const safePage = Number.isSafeInteger(page) && page > 0 ? page : 1;
    const safeLimit =
      Number.isSafeInteger(limit) && limit >= 1 && limit <= 100 ? limit : 20;
    const repository = this.dataSource.getRepository(InventoryMovement);
    const where = productId ? { productId } : {};
    const [data, total] = await repository.findAndCount({
      where,
      withDeleted: true,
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

  // Acquire the complete set before changing any product, including unchanged
  // lines whose current cost is needed for a new snapshot.
  async lockProducts(
    manager: EntityManager,
    ids: Iterable<number>,
    includeArchived = false,
  ) {
    const unique = Array.from(new Set(ids));
    if (!unique.length) return new Map<number, Product>();
    const query = manager
      .getRepository(Product)
      .createQueryBuilder('product')
      .where('product.id IN (:...ids)', { ids: unique })
      .orderBy('product.id', 'ASC')
      .setLock('pessimistic_write');
    if (includeArchived) query.withDeleted();
    const rows = await query.getMany();
    const products = new Map(rows.map((product) => [product.id, product]));
    for (const id of unique) {
      if (!products.has(id))
        throw new NotFoundException(`Product ${id} not found`);
    }
    return products;
  }

  async changeStock(
    manager: EntityManager,
    params: ChangeStockParams,
    lockedProduct?: Product,
  ) {
    const { productId, quantityChange, type, referenceId, reason } = params;

    if (!Number.isInteger(quantityChange) || quantityChange === 0) {
      throw new BadRequestException(
        'Quantity change must be a non-zero integer',
      );
    }

    const productRepository = manager.getRepository(Product);
    const product =
      lockedProduct ??
      (await this.lockProducts(manager, [productId])).get(productId)!;
    if (product.id !== productId)
      throw new Error('Stock change product mismatch');

    const newStock = product.stockQuantity + quantityChange;

    if (newStock < 0) {
      throw new BadRequestException(
        `Insufficient stock for product ${product.name}: available ${product.stockQuantity}, requested ${-quantityChange}`,
      );
    }

    product.stockQuantity = newStock;
    product.isAvailable = !product.archivedAt && newStock > 0;

    await productRepository.save(product);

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
