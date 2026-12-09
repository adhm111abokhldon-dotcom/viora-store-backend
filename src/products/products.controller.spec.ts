import { Test, TestingModule } from '@nestjs/testing';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';

describe('ProductsController', () => {
  let controller: ProductsController;
  const productsService = {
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
