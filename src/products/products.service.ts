import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository, ILike, Brackets } from 'typeorm';

import { Product } from './entities/product.entity.js';
import { UpdateProductDto } from './dtos/update-product.dto.js';
import { ProductImagesService, type ImageChanges } from './product-images.service.js';
import { CreateProductDto } from './dtos/create-product.dto.js';

export interface ProductListQuery {
  search?: string;
  brand?: string;
  isAvailable?: boolean;
  isVisible?: boolean;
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

  async create(dto: CreateProductDto) {
    return this.productRepository.manager.transaction(async (manager) => {
      const repository = manager.getRepository(Product);
      const slug = dto.slug?.trim() || this.generateSlug(dto.name);

      const existingSlug = await repository.findOne({
        where: { slug },
        select: { id: true },
      });
      if (existingSlug) {
        throw new BadRequestException('A product with this slug already exists');
      }

      const stockQuantity = dto.stockQuantity ?? 0;
      const product = repository.create({
        name: dto.name.trim(),
        brand: dto.brand?.trim() || null,
        slug,
        costPrice: dto.costPrice.toFixed(2),
        defaultSalePrice: dto.defaultSalePrice.toFixed(2),
        stockQuantity,
        isAvailable: dto.isAvailable ?? stockQuantity > 0,
        isVisible: dto.isVisible ?? false,
        shortDescription: dto.shortDescription?.trim() || null,
        description: dto.description?.trim() || null,
        benefits: dto.benefits?.trim() || null,
        ingredients: dto.ingredients?.trim() || null,
        howToUse: dto.howToUse?.trim() || null,
        size: dto.size === null || dto.size === undefined
          ? null
          : dto.size.toFixed(2).replace(/\.?0+$/, ''),
        sizeUnit: dto.sizeUnit?.trim() || null,
        productNumber: null,
      });

      const saved = await repository.save(product);
      saved.productNumber = `PRD-${saved.id}`;
      await repository.save(saved);
      return repository.findOne({
        where: { id: saved.id },
        relations: { images: true },
      });
    });
  }

  private generateSlug(name: string): string {
    return name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'product';
  }

  async findAll(query: ProductListQuery) {
    this.validatePagination(query.page, query.limit);

    const builder = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.images', 'image')
      .orderBy('product.createdAt', 'DESC')
      .addOrderBy('product.id', 'DESC');

    this.applyProductFilters(builder, query);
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
    query: Pick<ProductListQuery, 'search' | 'brand' | 'isAvailable' | 'isVisible'>,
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

  private toPublicProduct(product: Product) {
    return {
      id: product.id,
      name: product.name,
      productNumber: product.productNumber,
      brand: product.brand,
      slug: product.slug,
      defaultSalePrice: product.defaultSalePrice,
      isAvailable: product.isAvailable,
      shortDescription: product.shortDescription,
      description: product.description,
      benefits: product.benefits,
      ingredients: product.ingredients,
      howToUse: product.howToUse,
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
    return this.productRepository.find({
      where: [
        { name: ILike(`%${normalizedQuery}%`) },
        { brand: ILike(`%${normalizedQuery}%`) },
        { description: ILike(`%${normalizedQuery}%`) },
      ],
      relations: { images: true },
      order: { createdAt: 'DESC' },
    }).then((products) => products);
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
    }).then((products) => products.map((product) => this.toPublicProduct(product)));
  }

  async findStorefrontProduct(slug: string) {
    const product = await this.productRepository.findOne({
      where: { slug, isVisible: true },
      relations: { images: true },
    });

    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return this.toPublicProduct(product);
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
      return this.toPublicProduct(updatedProduct);
    } catch (error) {
      await this.productImagesService.deleteCloudinaryImages(uploadedPublicIds);
      throw error;
    }
  }
}
