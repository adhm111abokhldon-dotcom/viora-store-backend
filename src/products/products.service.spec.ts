import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Brackets } from 'typeorm';

import { Product } from './entities/product.entity.js';
import { ProductsService } from './products.service.js';
import { ProductImagesService } from './product-images.service.js';

describe('ProductsService', () => {
  let service: ProductsService;
  let productRepository: {
    createQueryBuilder: ReturnType<typeof vi.fn>;
    find: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
  };
  let queryBuilder: {
    where: ReturnType<typeof vi.fn>;
    andWhere: ReturnType<typeof vi.fn>;
    skip: ReturnType<typeof vi.fn>;
    take: ReturnType<typeof vi.fn>;
    getManyAndCount: ReturnType<typeof vi.fn>;
  };

  const product = {
    id: 1,
    name: 'Hydrating Serum',
    productNumber: 'SER-1',
    brand: 'Viora',
    slug: 'hydrating-serum',
    costPrice: '5.00',
    defaultSalePrice: '20.00',
    stockQuantity: 12,
    isAvailable: true,
    isVisible: true,
    shortDescription: 'Short description',
    description: 'Full description',
    benefits: 'Hydration',
    ingredients: 'Water',
    howToUse: 'Apply',
    size: '30',
    sizeUnit: 'ml',
    images: [{ url: 'https://example.test/serum.jpg' }],
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
  };

  beforeEach(async () => {
    queryBuilder = {
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      take: vi.fn().mockReturnThis(),
      getManyAndCount: vi.fn().mockResolvedValue([[product], 1]),
    };
    productRepository = {
      createQueryBuilder: vi.fn(() => ({
        leftJoinAndSelect: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        addOrderBy: vi.fn().mockReturnThis(),
        ...queryBuilder,
      })),
      find: vi.fn().mockResolvedValue([product]),
      findOne: vi.fn().mockResolvedValue(product),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProductsService,
        { provide: getRepositoryToken(Product), useValue: productRepository },
        { provide: ProductImagesService, useValue: {} },
      ],
    }).compile();

    service = module.get<ProductsService>(ProductsService);
  });

  it('combines search and multiple filters with pagination metadata', async () => {
    queryBuilder.getManyAndCount.mockResolvedValueOnce([[product], 3]);
    const result = await service.findAll({
      search: 'serum',
      brand: 'Viora',
      isAvailable: true,
      isVisible: false,
      page: 2,
      limit: 1,
    });

    expect(productRepository.createQueryBuilder).toHaveBeenCalledWith('product');
    expect(queryBuilder.where).toHaveBeenCalledWith(
      expect.any(Brackets),
      { search: '%serum%' },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledTimes(3);
    expect(queryBuilder.where.mock.calls[0][0]).toBeInstanceOf(Brackets);
    expect(queryBuilder.where.mock.calls[0][1]).toEqual({
      search: '%serum%',
    });
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'product.brand ILIKE :brand',
      { brand: 'Viora' },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'product.isAvailable = :isAvailable',
      { isAvailable: true },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'product.isVisible = :isVisible',
      { isVisible: false },
    );
    expect(queryBuilder.skip).toHaveBeenCalledWith(1);
    expect(queryBuilder.take).toHaveBeenCalledWith(1);
    expect(result.meta).toEqual({
      total: 3,
      page: 2,
      limit: 1,
      totalPages: 3,
    });
    expect(result.data[0]).toMatchObject({
      name: product.name,
      defaultSalePrice: product.defaultSalePrice,
      images: ['https://example.test/serum.jpg'],
    });
    expect(result.data[0]).not.toHaveProperty('costPrice');
    expect(result.data[0]).not.toHaveProperty('stockQuantity');
  });

  it('returns only storefront-safe fields for the public slug response', async () => {
    const result = await service.findStorefrontProduct(product.slug);

    expect(productRepository.findOne).toHaveBeenCalledWith({
      where: { slug: product.slug, isVisible: true },
      relations: { images: true },
    });
    expect(result).toMatchObject({
      name: product.name,
      defaultSalePrice: product.defaultSalePrice,
      description: product.description,
      images: ['https://example.test/serum.jpg'],
      isAvailable: true,
    });
    expect(result).not.toHaveProperty('costPrice');
    expect(result).not.toHaveProperty('stockQuantity');
  });

  it('keeps the existing search operation and returns safe product data', async () => {
    const [result] = await service.searchProducts('serum');

    expect(productRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { name: expect.anything() },
          { brand: expect.anything() },
          { description: expect.anything() },
        ],
      }),
    );
    expect(result).toMatchObject({
      name: product.name,
      defaultSalePrice: product.defaultSalePrice,
    });
    expect(result).not.toHaveProperty('costPrice');
    expect(result).not.toHaveProperty('stockQuantity');
  });

  it('starts filter-only queries with a WHERE clause', async () => {
    await service.findAll({
      brand: 'Viora',
      page: 1,
      limit: 20,
    });

    expect(queryBuilder.where).toHaveBeenCalledWith(
      'product.brand ILIKE :brand',
      { brand: 'Viora' },
    );
    expect(queryBuilder.andWhere).not.toHaveBeenCalled();
  });

  it('rejects invalid pagination values', async () => {
    await expect(
      service.findAll({
        page: 0,
        limit: 20,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
