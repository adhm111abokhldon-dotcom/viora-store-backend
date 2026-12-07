import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike } from 'typeorm';

import { Product } from './entities/product.entity.js';
import { UpdateProductDto } from './dtos/update-product.dto.js';
import { ProductImagesService, type ImageChanges } from './product-images.service.js';

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    private readonly productImagesService: ProductImagesService,
  ) {}

  async findAll() {
    return this.productRepository.find({
      relations: { images: true },
      order: { createdAt: 'DESC' },
    });
  }

  searchProducts(name: string) {
    const normalizedQuery = (name ?? '').trim();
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

  async findOneBySlug(slug: string, visibleOnly = false) {
    const where = visibleOnly ? { slug, isVisible: true } : { slug };
    const product = await this.productRepository.findOne({
      where,
      relations: { images: true },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return product;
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

    // Return storefront-safe data (exclude internal cost price from display)
    return {
      id: product.id,
      name: product.name,
      productNumber: product.productNumber,
      brand: product.brand,
      slug: product.slug,
      costPrice: product.costPrice,
      defaultSalePrice: product.defaultSalePrice,
      stockQuantity: product.stockQuantity,
      isAvailable: product.isAvailable,
      isVisible: product.isVisible,
      shortDescription: product.shortDescription,
      description: product.description,
      benefits: product.benefits,
      ingredients: product.ingredients,
      howToUse: product.howToUse,
      size: product.size,
      sizeUnit: product.sizeUnit,
      images: product.images.map((image) => image.url),
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
    };
  }

  async updateVisibility(id: number, isVisible: boolean) {
    const product = await this.productRepository.findOne({
      where: { id },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    product.isVisible = isVisible;
    await this.productRepository.save(product);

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

    try {
      const updatedProduct = await this.productRepository.manager.transaction(
        async (manager) => {
          const productRepository = manager.getRepository(Product);
          const product = await productRepository.findOne({
            where: { slug },
            relations: { images: true },
          });

          if (!product) {
            throw new NotFoundException('Product not found');
          }

          if (dto.name !== undefined) product.name = dto.name;
          if (dto.brand !== undefined) product.brand = dto.brand;
          if (dto.defaultSalePrice !== undefined) {
            product.defaultSalePrice = dto.defaultSalePrice.toFixed(2);
          }
          if (dto.shortDescription !== undefined) {
            product.shortDescription = dto.shortDescription;
          }
          if (dto.description !== undefined) product.description = dto.description;
          if (dto.benefits !== undefined) product.benefits = dto.benefits;
          if (dto.ingredients !== undefined) product.ingredients = dto.ingredients;
          if (dto.howToUse !== undefined) product.howToUse = dto.howToUse;
          if (dto.size !== undefined) {
            product.size = dto.size === null ? null : String(dto.size);
          }
          if (dto.sizeUnit !== undefined) product.sizeUnit = dto.sizeUnit;
          if (dto.isVisible !== undefined) product.isVisible = dto.isVisible;

          const savedProduct = await productRepository.save(product);
          const images = await this.productImagesService.updateImages(
            manager,
            savedProduct,
            files,
            imageChanges,
            uploadedPublicIds,
            deletedPublicIds,
          );

          return Object.assign(savedProduct, { images });
        },
      );

      await this.productImagesService.deleteCloudinaryImages(deletedPublicIds);
      return updatedProduct;
    } catch (error) {
      await this.productImagesService.deleteCloudinaryImages(uploadedPublicIds);
      throw error;
    }
  }
}
