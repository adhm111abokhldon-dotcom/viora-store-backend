import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToMany,
  CreateDateColumn,
  Index,
} from 'typeorm';

import { PurchaseItem } from './purchase-item.entity.js';

@Entity('purchases')
@Index('IDX_PURCHASES_REFERENCENUMBER', ['referenceNumber'])
@Index('IDX_PURCHASES_PURCHASEDATE', ['purchaseDate'])
export class Purchase {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ length: 150 })
  supplierName: string;

  @Column({ type: 'date' })
  purchaseDate: string;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'numeric', precision: 10, scale: 2 })
  productsCost: string;

  @Column({
    type: 'numeric',
    precision: 10,
    scale: 2,
    default: 0,
  })
  deliveryCost: string;

  @Column({ type: 'numeric', precision: 10, scale: 2 })
  totalCost: string;

  @Column({ type: 'text', nullable: true })
  invoiceImageUrl: string | null;

  @Column({ type: 'text', nullable: true })
  invoicePublicId: string | null;

  /**
   * Optional supplier reference number for search.
   */
  @Column({ type: 'varchar', length: 255, nullable: true })
  referenceNumber: string | null;

  @Column({ type: 'varchar', unique: true, length: 30, nullable: true })
  purchaseNumber: string | null;

  @OneToMany(() => PurchaseItem, (item) => item.purchase, {
    cascade: true,
  })
  items: PurchaseItem[];

  @CreateDateColumn()
  createdAt: Date;
}
