import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';

import { Product } from '../../products/entities/product.entity.js';

export enum InventoryMovementType {
  PURCHASE = 'purchase',
  ORDER = 'order',
  ORDER_UPDATE = 'order_update',
  ORDER_CANCEL = 'order_cancel',
}

@Entity('inventory_movements')
export class InventoryMovement {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'productId' })
  product: Product;

  @Column()
  productId: number;

  @Column({ type: 'integer' })
  quantityChange: number;

  @Column({
    type: 'enum',
    enum: InventoryMovementType,
  })
  type: InventoryMovementType;

  @Column({ type: 'integer', nullable: true })
  referenceId: number | null;

  @CreateDateColumn()
  createdAt: Date;
}