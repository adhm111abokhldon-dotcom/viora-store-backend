import type { DataSource, EntityManager } from 'typeorm';
import { ProductImage } from './entities/product-image.entity.js';

export async function firstImages(
  source: DataSource | EntityManager,
  ids: number[],
) {
  const images = ids.length
    ? await source
        .getRepository(ProductImage)
        .createQueryBuilder('image')
        .withDeleted()
        .innerJoin('image.product', 'product')
        .distinctOn(['image.productId'])
        .select(['image.productId', 'image.url', 'image.id'])
        .where('image.productId = ANY(:ids)', { ids })
        .orderBy('image.productId')
        .addOrderBy('image.sortOrder')
        .addOrderBy('image.id')
        .getMany()
    : [];
  return new Map(images.map((image) => [image.productId, image.url]));
}
