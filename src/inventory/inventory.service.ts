import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { EntityManager } from 'typeorm';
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
}

@Injectable()
export class InventoryService {
  async changeStock(manager: EntityManager, params: ChangeStockParams) {
    const { productId, quantityChange, type, referenceId } = params;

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
