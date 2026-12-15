import {
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { Order } from './order.entity.js';
import { Product } from '../../products/entities/product.entity.js';

@Entity('order_items')
@Index('IDX_ORDER_ITEMS_ORDER', ['order'])
export class OrderItem {
  // Hydrated in a single batch for order reads, never persisted.
  productImageUrl?: string | null;

  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Order, (order) => order.items, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'orderId' })
  order: Relation<Order>;

  @Column()
  productId: number;

  @ManyToOne(() => Product, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'productId' })
  product: Product | null;

  @Column({ length: 150 })
  productName: string;

  @Column({ type: 'integer' })
  quantity: number;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
  })
  unitCost: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 6,
    default: 0,
  })
  allocatedProfit: string;

  @Column({ type: 'numeric', precision: 10, scale: 2 })
  unitSalePrice: string;
}
