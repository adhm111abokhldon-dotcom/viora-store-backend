import { BadRequestException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { ProductImage } from './entities/product-image.entity.js';
import { Product } from './entities/product.entity.js';
import { ProductImageType } from './enums/product-images-type.enum.js';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';

export interface ImageUpdate {
  id: number;
  type?: ProductImageType;
  sortOrder?: number;
}

export interface NewImage {
  fileIndex: number;
  type: ProductImageType;
  sortOrder?: number;
}

export interface ImageChanges {
  deleteIds?: number[];
  updates?: ImageUpdate[];
  additions?: NewImage[];
}

@Injectable()
export class ProductImagesService {
  constructor(private readonly cloudinaryService: CloudinaryService) {}

  async updateImages(
    manager: EntityManager,
    product: Product,
    files: Express.Multer.File[],
    changes: ImageChanges,
    uploadedPublicIds: string[],
    deletedPublicIds: string[],
  ) {
    const imageRepository = manager.getRepository(ProductImage);

    const deleteIds = changes.deleteIds ?? [];
    const updates = changes.updates ?? [];
    const additions = changes.additions ?? [];

    const existingImages = await imageRepository.find({
      where: { productId: product.id },
    });

    const existingIds = new Set(existingImages.map((image) => image.id));

    // Validate image ownership
    for (const id of [...deleteIds, ...updates.map((item) => item.id)]) {
      if (!existingIds.has(id)) {
        throw new BadRequestException(
          `Image ${id} does not belong to this product`,
        );
      }
    }

    if (files.length !== additions.length)
      throw new BadRequestException(
        'Each uploaded file needs one image addition',
      );
    // Validate uploaded file indexes
    for (const item of additions) {
      if (
        !Number.isInteger(item.fileIndex) ||
        item.fileIndex < 0 ||
        item.fileIndex >= files.length
      ) {
        throw new BadRequestException('Invalid image file index');
      }

      if (!Object.values(ProductImageType).includes(item.type)) {
        throw new BadRequestException('Invalid image type');
      }
    }

    // Upload new images
    const uploadedImages: {
      url: string;
      publicId: string;
      type: ProductImageType;
      sortOrder: number;
    }[] = [];

    for (const item of additions) {
      const result = await this.cloudinaryService.uploadImage(
        files[item.fileIndex],
      );

      uploadedPublicIds.push(result.public_id);

      uploadedImages.push({
        url: result.secure_url,
        publicId: result.public_id,
        type: item.type,
        sortOrder: item.sortOrder ?? 0,
      });
    }

    // Identify images to delete
    const imagesToDelete = existingImages.filter((image) =>
      deleteIds.includes(image.id),
    );

    deletedPublicIds.push(...imagesToDelete.map((image) => image.publicId));

    // Update existing images
    for (const item of updates) {
      const image = existingImages.find((img) => img.id === item.id)!;

      if (item.type !== undefined) {
        image.type = item.type;
      }

      if (item.sortOrder !== undefined) {
        image.sortOrder = item.sortOrder;
      }
    }

    // Delete database records
    if (imagesToDelete.length) {
      await imageRepository.remove(imagesToDelete);
    }

    // Save updated records
    const remainingImages = existingImages.filter(
      (image) => !deleteIds.includes(image.id),
    );

    const changedImages = remainingImages.filter((image) =>
      updates.some((item) => item.id === image.id),
    );

    if (changedImages.length) {
      await imageRepository.save(changedImages);
    }

    // Save new image records
    if (uploadedImages.length) {
      const newImages = uploadedImages.map((image) =>
        imageRepository.create({
          ...image,
          product,
          productId: product.id,
        }),
      );

      await imageRepository.save(newImages);
    }

    return imageRepository.find({
      where: { productId: product.id },
      order: { sortOrder: 'ASC', id: 'ASC' },
    });
  }
  async deleteCloudinaryImages(publicIds: string[]) {
    return Promise.allSettled(
      publicIds.map((publicId) => this.cloudinaryService.deleteImage(publicId)),
    );
  }
}
