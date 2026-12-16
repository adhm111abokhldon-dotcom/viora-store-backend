import {
  Column,
  DeleteDateColumn,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ProductImage } from './product-image.entity.js';
import type { Relation } from 'typeorm';

@Entity('products')
export class Product {
  @PrimaryGeneratedColumn()
  id: number;

  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  archivedAt: Date | null;

  // Basic information
  @Column({ length: 150 })
  name: string;

  @Column({ type: 'varchar', unique: true, nullable: true, length: 50 })
  productNumber: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  brand: string | null;

  @Column({ unique: true, length: 180 })
  slug: string;
  @OneToMany(() => ProductImage, (image) => image.product)
  images: Relation<ProductImage>[];

  // Financial information
  @Column({ type: 'numeric', precision: 10, scale: 2 })
  costPrice: string;

  @Column({ type: 'numeric', precision: 10, scale: 2 })
  defaultSalePrice: string;

  // Inventory
  @Column({ type: 'integer', default: 0 })
  stockQuantity: number;

  // Storefront information
  @Column({ type: 'text', nullable: true })
  shortDescription: string | null;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'text', nullable: true })
  benefits: string | null;

  @Column({ type: 'text', nullable: true })
  ingredients: string | null;

  @Column({ type: 'text', nullable: true })
  howToUse: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  size: string | null;
  @Column({ type: 'varchar', length: 10, nullable: true })
  sizeUnit: string | null;

  // Website visibility
  @Column({ default: false })
  isVisible: boolean;
  @Column()
  isAvailable: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
