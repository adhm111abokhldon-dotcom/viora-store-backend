import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
} from 'typeorm';

import { Order } from '../../orders/entities/order.entity.js';
import { AdStatus } from '../enums/ad-status.enum.js';

@Entity('ads')
export class Ad {
  @PrimaryGeneratedColumn()
  id: number;
  @Column({
    type: 'varchar',
    length: 20,
    default: AdStatus.ACTIVE,
  })
  status: AdStatus;
  @Column({ unique: true, length: 150 })
  externalAdId: string;

  @Column({ length: 255 })
  adName: string;

  @Column({ type: 'varchar', nullable: true, length: 150 })
  campaignId: string | null;

  @Column({ type: 'varchar', nullable: true, length: 255 })
  campaignName: string | null;

  @Column({ type: 'varchar', nullable: true, length: 150 })
  adSetId: string | null;

  @Column({ type: 'varchar', nullable: true, length: 255 })
  adSetName: string | null;

  @OneToMany(() => Order, (order) => order.ad)
  orders: Order[];

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
  })
  totalSpend: string;

  @Column({ default: true })
  isActive: boolean;

  @Column({ type: 'timestamp', nullable: true })
  lastSyncedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
