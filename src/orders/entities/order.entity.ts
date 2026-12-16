import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  UpdateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index,
} from 'typeorm';

import { Ad } from '../../ads/entities/ad.entity.js';
import { OrderItem } from './order-item.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

@Entity('orders')
@Index('IDX_ORDERS_STATUS_DELIVEREDAT', ['status', 'deliveredAt'])
@Index('IDX_ORDERS_ADID_STATUS', ['ad', 'status'])
@Index('IDX_ORDERS_CREATED', ['createdAt', 'id'])
export class Order {
  @Column({ type: 'varchar', length: 24, nullable: true, unique: true })
  legacyMongoId: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true, unique: true })
  legacyOrderNumber: string | null;

  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  deletedAt: Date | null;

  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', unique: true, length: 50, nullable: true })
  orderNumber: string | null;
  @Column({ type: 'varchar', length: 24 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  orderId: string;

  @Column({ length: 150 })
  customerName: string;

  @Column({ length: 30 })
  phone: string;

  @Column({ type: 'text', nullable: true })
  address: string | null;

  @Column({
    type: 'enum',
    enum: OrderStatus,
    default: OrderStatus.PENDING,
  })
  status: OrderStatus;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
  })
  totalAmount: string;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    default: 4,
  })
  deliveryCost: string;

  /**
   * Delivery amount charged to the customer.
   * Never mixed into Product Sales or Product Profit.
   */
  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    default: 0,
  })
  deliveryCharged: string;

  @Column({ type: 'boolean', nullable: true, default: false })
  isPaymentReceived: boolean | null;

  @Column({ type: 'timestamp', nullable: true })
  confirmedAt: Date | null;

  /**
   * Delivery timestamp. Set once when the order transitions to Delivered.
   * Used for realized sales/profit reporting.
   */
  @Column({ type: 'timestamp', nullable: true })
  deliveredAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ type: 'text', nullable: true })
  cancellationReason: string | null;

  @ManyToOne(() => Ad, (ad) => ad.orders, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'adId' })
  ad: Ad | null;

  @OneToMany(() => OrderItem, (item) => item.order)
  items: OrderItem[];

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
