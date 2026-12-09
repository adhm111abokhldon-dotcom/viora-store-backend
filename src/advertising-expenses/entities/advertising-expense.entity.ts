import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';

import { Ad } from '../../ads/entities/ad.entity.js';

@Entity('advertising_expenses')
@Index('IDX_ADVERTISING_EXPENSES_ADID_DATE', ['ad', 'date'])
export class AdvertisingExpense {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  adId: number;

  @ManyToOne(() => Ad, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'adId' })
  ad: Ad;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
  })
  amount: string;

  @Column({ type: 'date' })
  date: string;

  @Column({ type: 'varchar', length: 100 })
  platform: string;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
