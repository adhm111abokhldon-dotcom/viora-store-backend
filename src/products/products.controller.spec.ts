import { Test, TestingModule } from '@nestjs/testing';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';

describe('ProductsController', () => {
  let controller: ProductsController;
  const productsService = {
    update: vi.fn(),
    create: vi.fn(),
    findAll: vi.fn(),
    searchProducts: vi.fn(),
    findStorefrontProduct: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [{ provide: ProductsService, useValue: productsService }],
    }).compile();

    controller = module.get<ProductsController>(ProductsController);
  });

  it.each([
    { category: 'cream' },
    { category: null },
    { skinConcerns: [] },
    { skinConcerns: ['glow'] },
    { category: 'serum', skinConcerns: ['acne-pores', 'hydration'] },
    ...[null, 0, 10, 50, 100].map((discountPercentage) => ({
      discountPercentage,
    })),
  ])('accepts multipart product data %j', async (product) => {
    const data = JSON.stringify({ product });
    await controller.update('sample', data);
    expect(productsService.update).toHaveBeenLastCalledWith(
      'sample',
      expect.objectContaining(product),
      [],
      {},
    );
    await controller.create(data);
    expect(productsService.create).toHaveBeenLastCalledWith(
      expect.objectContaining(product),
      [],
      {},
    );
  });

  it.each([
    { category: 'Serum' },
    { skinConcerns: ['fine-lines', 'hydration'] },
    { skinConcerns: 'glow' },
    ...[-1, 101, 1.5, '50', 'NaN', 'Infinity'].map((discountPercentage) => ({
      discountPercentage,
    })),
  ])('rejects before writing %j', async (product) => {
    productsService.update.mockClear();
    await expect(
      controller.update('sample', JSON.stringify({ product })),
    ).rejects.toMatchObject({ status: 400 });
    expect(productsService.update).not.toHaveBeenCalled();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('starts filtered requests on page 1 when no page is supplied', async () => {
    await controller.findAll('serum', undefined, 'Viora', 'true', 'false');

    expect(productsService.findAll).toHaveBeenCalledWith({
      search: 'serum',
      brand: 'Viora',
      isAvailable: true,
      isVisible: false,
      page: 1,
      limit: 20,
    });
  });
});
