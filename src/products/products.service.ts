import {
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike, Not } from 'typeorm';

import { Product } from './entities/product.entity.js';
import { UpdateProductDto } from './dtos/update-product.dto.js';
import {
  ProductImagesService,
  ImageChanges,
} from './product-images.service.js';
import { ProductImage } from './entities/product-image.entity.js';

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,

    private readonly productImagesService: ProductImagesService,
  ) {}

  async findOne(id: number) {
    const product = await this.productRepository.findOne({
      where: { id },
      relations: { images: true },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return product;
  }

  async findOneBySlug(slug: string) {
    const product = await this.productRepository.findOne({
      where: { slug },
      relations: { images: true },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return product;
  }

  findAll() {
    return this.productRepository.find({
      relations: { images: true },
      order: { createdAt: 'DESC' },
    });
  }

  findStorefrontProducts() {
    return this.productRepository.find({
      where: { isVisible: true },
      relations: { images: true },
      order: { createdAt: 'DESC' },
    });
  }

  async findStorefrontProduct(slug: string) {
    const product = await this.productRepository.findOne({
      where: { slug, isVisible: true },
      relations: { images: true },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return product;
  }
  async update(
    slug: string,
    dto: UpdateProductDto,
    files: Express.Multer.File[],
    imageChanges: ImageChanges,
  ) {
    const uploadedPublicIds: string[] = [];
    const deletedPublicIds: string[] = [];

    let result: Product & {images:ProductImage[]};

    try {
      result = await this.productRepository.manager.transaction(
        async (manager) => {
          const productRepository = manager.getRepository(Product);

          const product = await productRepository.findOne({
            where: { slug },
          });

          if (!product) {
            throw new NotFoundException('Product not found');
          }

          // Check slug uniqueness
          if (dto.slug !== undefined && dto.slug !== product.slug) {
            const existing = await productRepository.findOne({
              where: {
                slug: dto.slug,
                id: Not(product.id),
              },
              select: { id: true },
            });

            if (existing) {
              throw new ConflictException(
                `Slug "${dto.slug}" is already in use`,
              );
            }
          }

          // Basic information
          if (dto.name !== undefined) product.name = dto.name;
          if (dto.brand !== undefined) product.brand = dto.brand;
          if (dto.slug !== undefined) product.slug = dto.slug;

          // Sale price
          if (dto.defaultSalePrice !== undefined) {
            product.defaultSalePrice = dto.defaultSalePrice.toFixed(2);
          }

          // Content
          if (dto.shortDescription !== undefined) {
            product.shortDescription = dto.shortDescription;
          }

          if (dto.description !== undefined) {
            product.description = dto.description;
          }

          if (dto.benefits !== undefined) {
            product.benefits = dto.benefits;
          }

          if (dto.ingredients !== undefined) {
            product.ingredients = dto.ingredients;
          }

          if (dto.howToUse !== undefined) {
            product.howToUse = dto.howToUse;
          }

          // Size
          if (dto.size !== undefined) {
            product.size = dto.size === null ? null : dto.size.toFixed(2);
          }

          if (dto.sizeUnit !== undefined) {
            product.sizeUnit = dto.sizeUnit;
          }

          // Visibility
          if (dto.isVisible !== undefined) {
            product.isVisible = dto.isVisible;
          }

          const savedProduct = await productRepository.save(product);

          // Update images in the same transaction
          const images = await this.productImagesService.updateImages(
            manager,
            savedProduct,
            files,
            imageChanges,
            uploadedPublicIds,
            deletedPublicIds,
          );

          return {
            ...savedProduct,
            images,
          };
        },
      );
    } catch (error) {
      // Rollback newly uploaded Cloudinary images
      await this.productImagesService.deleteCloudinaryImages(uploadedPublicIds);

      throw error;
    }

    // Delete old Cloudinary images only after DB commit
    await this.productImagesService.deleteCloudinaryImages(deletedPublicIds);

    return result;
  }

  async updateVisibility(id: number, isVisible: boolean) {
    const product = await this.findOne(id);
    product.isVisible = isVisible;

    return this.productRepository.save(product);
  }

  async searchProducts(query: string) {
    const normalizedQuery = (query ?? '').trim();

    if (!normalizedQuery) return [];

    return this.productRepository.find({
      where: [
        { name: ILike(`%${normalizedQuery}%`) },
        { brand: ILike(`%${normalizedQuery}%`) },
        { description: ILike(`%${normalizedQuery}%`) },
      ],
      relations: { images: true },
      order: { createdAt: 'DESC' },
    });
  }
}
