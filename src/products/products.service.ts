import { localized, type Language } from './storefront.js';
import type { StorefrontQuery } from './dtos/storefront-query.dto.js';
import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import {
  InventoryMovement,
  InventoryMovementType,
} from '../inventory/entities/inventory-movement.entity.js';
import {
  Repository,
  ArrayContains,
  ILike,
  Brackets,
  QueryFailedError,
} from 'typeorm';

import { Product } from './entities/product.entity.js';
import { UpdateProductDto } from './dtos/update-product.dto.js';
import {
  ProductImagesService,
  type ImageChanges,
} from './product-images.service.js';

export interface ProductListQuery {
  search?: string;
  brand?: string;
  isAvailable?: boolean;
  isVisible?: boolean;
  stockStatus?: string;
  page: number;
  limit: number;
}

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    private readonly productImagesService: ProductImagesService,
  ) {}

  async findAll(query: ProductListQuery) {
    this.validatePagination(query.page, query.limit);

    const builder = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.images', 'image')
      .orderBy('product.createdAt', 'DESC')
      .addOrderBy('product.id', 'DESC');

    this.applyProductFilters(builder, query);
    if (query.stockStatus !== undefined) {
      switch (query.stockStatus) {
        case 'low_stock':
          builder.andWhere('product.stockQuantity BETWEEN 1 AND 10');
          break;
        case 'out_of_stock':
          builder.andWhere('product.stockQuantity = 0');
          break;
        case 'in_stock':
          builder.andWhere('product.stockQuantity > 10');
          break;
        default:
          throw new BadRequestException('Invalid stockStatus');
      }
    }
    const [products, total] = await builder
      .skip((query.page - 1) * query.limit)
      .take(query.limit)
      .getManyAndCount();

    return {
      data: products,
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  private validatePagination(page: number, limit: number) {
    if (!Number.isSafeInteger(page) || page < 1) {
      throw new BadRequestException('Page must be a positive integer');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new BadRequestException('Limit must be between 1 and 100');
    }
  }

  private applyProductFilters(
    builder: ReturnType<Repository<Product>['createQueryBuilder']>,
    query: Pick<
      ProductListQuery,
      'search' | 'brand' | 'isAvailable' | 'isVisible'
    >,
  ) {
    let hasWhere = false;
    const addWhere = (
      condition: string | Brackets,
      parameters: Record<string, string | boolean>,
    ) => {
      if (hasWhere) {
        builder.andWhere(condition, parameters);
      } else {
        builder.where(condition, parameters);
        hasWhere = true;
      }
    };

    const search = query.search?.trim();
    if (search) {
      addWhere(
        new Brackets((searchBuilder) => {
          searchBuilder
            .where('product.name ILIKE :search')
            .orWhere('product.productNumber ILIKE :search')
            .orWhere('product.brand ILIKE :search')
            .orWhere('product.description ILIKE :search');
        }),
        { search: `%${search}%` },
      );
    }
    if (query.brand?.trim()) {
      addWhere('product.brand ILIKE :brand', {
        brand: query.brand.trim(),
      });
    }
    if (query.isAvailable !== undefined) {
      addWhere('product.isAvailable = :isAvailable', {
        isAvailable: query.isAvailable,
      });
    }
    if (query.isVisible !== undefined) {
      addWhere('product.isVisible = :isVisible', {
        isVisible: query.isVisible,
      });
    }
  }

  private toPublicProduct(product: Product, lang: Language = 'en') {
    return {
      id: product.id,
      name:
        localized(lang, product.nameEn, product.nameAr, product.name) ??
        product.name,
      productNumber: product.productNumber,
      brand: product.brand,
      slug: product.slug,
      defaultSalePrice: product.defaultSalePrice,
      discountPercentage: product.discountPercentage ?? null,
      isAvailable: product.isAvailable,
      shortDescription: localized(
        lang,
        product.shortDescriptionEn,
        product.shortDescriptionAr,
        product.shortDescription,
      ),
      description: localized(
        lang,
        product.descriptionEn,
        product.descriptionAr,
        product.description,
      ),
      benefits: localized(
        lang,
        product.benefitsEn,
        product.benefitsAr,
        product.benefits,
      ),
      ingredients: localized(
        lang,
        product.ingredientsEn,
        product.ingredientsAr,
        product.ingredients,
      ),
      howToUse: localized(
        lang,
        product.howToUseEn,
        product.howToUseAr,
        product.howToUse,
      ),
      seoTitle: localized(lang, product.seoTitleEn, product.seoTitleAr),
      seoDescription: localized(
        lang,
        product.seoDescriptionEn,
        product.seoDescriptionAr,
      ),
      category: product.category,
      skinConcerns: product.skinConcerns,
      isFeatured: product.isFeatured,
      isBestSeller: product.isBestSeller,
      sortOrder: product.sortOrder,
      size: product.size,
      sizeUnit: product.sizeUnit,
      images: (product.images ?? []).map((image) => image.url),
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
    };
  }

  searchProducts(name: string) {
    const normalizedQuery = (name ?? '').trim();
    if (!normalizedQuery) return [];
    return this.productRepository
      .find({
        where: [
          { name: ILike(`%${normalizedQuery}%`) },
          { brand: ILike(`%${normalizedQuery}%`) },
          { description: ILike(`%${normalizedQuery}%`) },
        ],
        relations: { images: true },
        order: { createdAt: 'DESC' },
      })
      .then((products) => products);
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

  findStorefrontProducts(query: StorefrontQuery = {}) {
    return this.productRepository
      .find({
        where: {
          isVisible: true,
          ...(query.brand?.trim() ? { brand: query.brand.trim() } : {}),
          ...(query.category ? { category: query.category } : {}),
          ...(query.concern
            ? { skinConcerns: ArrayContains([query.concern]) }
            : {}),
          ...(query.featured !== undefined
            ? { isFeatured: query.featured === 'true' }
            : {}),
          ...(query.bestSeller !== undefined
            ? { isBestSeller: query.bestSeller === 'true' }
            : {}),
        },
        relations: { images: true },
        order: { sortOrder: 'DESC', createdAt: 'DESC', id: 'DESC' },
      })
      .then((products) =>
        products.map((product) => this.toPublicProduct(product, query.lang)),
      );
  }

  async findStorefrontProduct(slug: string, lang: Language = 'en') {
    const product = await this.productRepository.findOne({
      where: { slug, isVisible: true },
      relations: { images: true },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return this.toPublicProduct(product, lang);
  }

  async archive(slug: string) {
    return this.productRepository.manager.transaction(
      'READ COMMITTED',
      async (manager) => {
        const repo = manager.getRepository(Product);
        // Order creation and edits take this same row lock before reserving stock.
        const product = await repo.findOne({
          where: { slug },
          withDeleted: true,
          lock: { mode: 'pessimistic_write' },
        });
        if (!product) throw new NotFoundException('Product not found');
        if (!product.archivedAt) {
          const pending = await manager.query(
            `SELECT 1 FROM order_items i JOIN orders o ON o.id=i."orderId"
             WHERE i."productId"=$1 AND o.status='pending' LIMIT 1`,
            [product.id],
          );
          if (pending.length)
            throw new ConflictException(
              'Cannot archive a product on a pending order',
            );
          await repo.update(product.id, {
            archivedAt: new Date(),
            isVisible: false,
            isAvailable: false,
          });
        }
        return { id: product.id, archived: true };
      },
    );
  }

  private async generateSlug(repo: Repository<Product>, name: string) {
    const stem =
      name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'product';
    const base = ['storefront', 'search', 'add-product'].includes(stem)
      ? stem + '-product'
      : stem;
    // Serialize equal base names without blocking unrelated catalog writes.
    await repo.query('SELECT pg_advisory_xact_lock(hashtext($1))', [base]);
    const taken = await repo
      .createQueryBuilder('p')
      .withDeleted()
      .select(['p.slug'])
      .where('p.slug = :base OR p.slug LIKE :prefix', {
        base,
        prefix: base + '-%',
      })
      .getMany();
    const used = new Set(taken.map((p) => p.slug));
    let slug = base;
    for (let suffix = 2; used.has(slug); suffix++) slug = base + '-' + suffix;
    return slug;
  }

  create(
    dto: UpdateProductDto,
    files: Express.Multer.File[],
    images: ImageChanges,
  ) {
    if (
      !dto.name?.trim() ||
      dto.costPrice === undefined ||
      dto.defaultSalePrice === undefined ||
      dto.stockQuantity === undefined
    )
      throw new BadRequestException(
        'Name, costPrice, defaultSalePrice and stockQuantity are required',
      );
    return this.saveProduct(null, dto, files, images);
  }

  update(
    slug: string,
    dto: UpdateProductDto,
    files: Express.Multer.File[],
    images: ImageChanges,
  ) {
    return this.saveProduct(slug, dto, files, images);
  }

  private async saveProduct(
    slug: string | null,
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
          const product =
            slug === null
              ? productRepository.create({
                  slug: await this.generateSlug(productRepository, dto.name!),
                  stockQuantity: 0,
                  isAvailable: false,
                  isVisible: false,
                })
              : await productRepository.findOne({
                  where: { slug },
                  lock: { mode: 'pessimistic_write' },
                });

          if (!product) {
            throw new NotFoundException('Product not found');
          }

          if (dto.slug !== undefined && dto.slug !== product.slug) {
            if (
              ['storefront', 'search', 'add-product'].includes(dto.slug) ||
              (await productRepository.exists({
                where: { slug: dto.slug },
                withDeleted: true,
              }))
            ) {
              throw new BadRequestException(
                'Slug is reserved or already in use',
              );
            }
            product.slug = dto.slug;
          }
          if (dto.name !== undefined) product.name = dto.name.trim();
          if (dto.costPrice !== undefined)
            product.costPrice = dto.costPrice.toFixed(2);
          if (dto.brand !== undefined) product.brand = dto.brand;
          if (dto.discountPercentage !== undefined) {
            product.discountPercentage = dto.discountPercentage || null;
          }
          if (dto.defaultSalePrice !== undefined) {
            product.defaultSalePrice = dto.defaultSalePrice.toFixed(2);
          }
          if (dto.shortDescription !== undefined) {
            product.shortDescription = dto.shortDescription;
          }
          if (dto.description !== undefined)
            product.description = dto.description;
          if (dto.benefits !== undefined) product.benefits = dto.benefits;
          if (dto.ingredients !== undefined)
            product.ingredients = dto.ingredients;
          if (dto.howToUse !== undefined) product.howToUse = dto.howToUse;
          for (const key of [
            'nameEn',
            'nameAr',
            'shortDescriptionEn',
            'shortDescriptionAr',
            'descriptionEn',
            'descriptionAr',
            'benefitsEn',
            'benefitsAr',
            'ingredientsEn',
            'ingredientsAr',
            'howToUseEn',
            'howToUseAr',
            'seoTitleEn',
            'seoTitleAr',
            'seoDescriptionEn',
            'seoDescriptionAr',
            'category',
            'skinConcerns',
            'isFeatured',
            'isBestSeller',
            'sortOrder',
          ] as const) {
            if (dto[key] !== undefined)
              Object.assign(product, { [key]: dto[key] });
          }
          if (dto.size !== undefined) {
            product.size = dto.size === null ? null : String(dto.size);
          }
          if (dto.sizeUnit !== undefined) product.sizeUnit = dto.sizeUnit;
          const previousStock = product.stockQuantity;
          if (dto.stockQuantity !== undefined) {
            product.stockQuantity = dto.stockQuantity;
            product.isAvailable = dto.stockQuantity > 0;
          }
          if (dto.isVisible !== undefined) product.isVisible = dto.isVisible;

          const savedProduct = await productRepository.save(product);
          if (slug === null) {
            savedProduct.productNumber = 'PRD-' + savedProduct.id;
            await productRepository.save(savedProduct);
          }
          const delta = savedProduct.stockQuantity - previousStock;
          if (delta) {
            await manager.getRepository(InventoryMovement).insert({
              productId: savedProduct.id,
              type: InventoryMovementType.MANUAL_ADJUSTMENT,
              quantityChange: delta,
              reason: slug === null ? 'Opening stock' : 'Product stock edit',
            });
          }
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
      if (
        error instanceof QueryFailedError &&
        error.driverError.code === '23505'
      )
        throw new ConflictException('Product number or slug already in use');
      throw error;
    }
  }
}
