import {
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { Product } from '../../products/entities/product.entity.js';
import { Purchase } from './purchase.entity.js';

@Entity('purchase_items')
@Index('IDX_PURCHASE_ITEMS_PURCHASE', ['purchaseId'])
@Index('IDX_PURCHASE_ITEMS_PRODUCT_PURCHASE', ['productId', 'purchaseId'])
export class PurchaseItem {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  purchaseId: number;

  @ManyToOne(() => Purchase, (purchase) => purchase.items, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'purchaseId' })
  purchase: Relation<Purchase>;

  @Column()
  productId: number;

  @ManyToOne(() => Product, {
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'productId' })
  product: Product;

  @Column({ type: 'integer' })
  quantity: number;

  @Column({ type: 'numeric', precision: 10, scale: 2 })
  unitCost: string;
}
