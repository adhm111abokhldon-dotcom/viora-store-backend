import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Ad } from './ad.entity.js';

@Entity('windsor_ad_daily_spend')
@Index('UQ_WINDSOR_AD_DAILY_SPEND_ADID_DATE', ['adId', 'date'], {
  unique: true,
})
export class WindsorAdDailySpend {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  adId: number;

  @ManyToOne(() => Ad, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'adId' })
  ad: Ad;

  @Column({ type: 'date' })
  date: string;

  @Column({ type: 'numeric', precision: 12, scale: 2 })
  amount: string;
}
