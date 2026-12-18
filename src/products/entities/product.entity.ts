import type { Category, Concern } from '../storefront.js';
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

  @Column({ type: 'smallint', nullable: true })
  discountPercentage: number | null;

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

  @Column({ type: 'varchar', nullable: true, length: 150 })
  nameEn: string | null;

  @Column({ type: 'varchar', nullable: true, length: 150 })
  nameAr: string | null;

  @Column({ type: 'text', nullable: true })
  shortDescriptionEn: string | null;

  @Column({ type: 'text', nullable: true })
  shortDescriptionAr: string | null;

  @Column({ type: 'text', nullable: true })
  descriptionEn: string | null;

  @Column({ type: 'text', nullable: true })
  descriptionAr: string | null;

  @Column({ type: 'text', nullable: true })
  benefitsEn: string | null;

  @Column({ type: 'text', nullable: true })
  benefitsAr: string | null;

  @Column({ type: 'text', nullable: true })
  ingredientsEn: string | null;

  @Column({ type: 'text', nullable: true })
  ingredientsAr: string | null;

  @Column({ type: 'text', nullable: true })
  howToUseEn: string | null;

  @Column({ type: 'text', nullable: true })
  howToUseAr: string | null;

  @Column({ type: 'varchar', nullable: true, length: 70 })
  seoTitleEn: string | null;

  @Column({ type: 'varchar', nullable: true, length: 70 })
  seoTitleAr: string | null;

  @Column({ type: 'varchar', nullable: true, length: 180 })
  seoDescriptionEn: string | null;

  @Column({ type: 'varchar', nullable: true, length: 180 })
  seoDescriptionAr: string | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  category: Category | null;

  @Column({ type: 'varchar', array: true, default: () => "'{}'" })
  skinConcerns: Concern[];

  @Column({ default: false })
  isFeatured: boolean;

  @Column({ default: false })
  isBestSeller: boolean;

  @Column({ type: 'integer', default: 0 })
  sortOrder: number;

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
