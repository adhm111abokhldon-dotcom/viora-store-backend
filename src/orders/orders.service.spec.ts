import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { OrdersService } from './orders.service.js';
import { Order } from './entities/order.entity.js';
import { Product } from '../products/entities/product.entity.js';
import { OrderStatus } from './enums/order-status.enum.js';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';
import { AppModule } from '../app.module.js';
import { hasTestDatabase } from '../../test/test-database.js';

describe.skipIf(!hasTestDatabase)('OrdersService (integration)', () => {
  let module: TestingModule;
  let service: OrdersService;
  let dataSource: DataSource;

  let testProductId: number;
  const testOrderIds: number[] = [];

  beforeEach(async () => {
    module = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CloudinaryService)
      .useValue({})
      .compile();

    service = module.get(OrdersService);
    dataSource = module.get(DataSource);
    await dataSource.runMigrations();

    const productRepo = dataSource.getRepository(Product);
    const testProduct = productRepo.create({
      name: 'Test Product',
      productNumber: 'TEST-' + Date.now(),
      brand: 'Test',
      slug: 'test-product-' + Date.now(),
      costPrice: '10.00',
      defaultSalePrice: '20.00',
      stockQuantity: 100,
      isAvailable: true,
      isVisible: false,
    });
    await productRepo.save(testProduct);
    testProductId = testProduct.id;
  });

  afterEach(async () => {
    const orderRepo = dataSource.getRepository(Order);
    const productRepo = dataSource.getRepository(Product);

    if (testOrderIds.length > 0) {
      await orderRepo.delete(testOrderIds);
      testOrderIds.length = 0;
    }
    await dataSource.query(
      'DELETE FROM inventory_movements WHERE "productId" = $1',
      [testProductId],
    );
    await productRepo.delete({ id: testProductId });

    await module.close();
  });

  it('creating a Pending order reserves inventory', async () => {
    const productRepo = dataSource.getRepository(Product);
    const productBefore = await productRepo.findOneBy({ id: testProductId });
    const initialStock = productBefore!.stockQuantity;

    const order = await service.create({
      customerName: 'Test Customer',
      phone: '1234567890',
      orderId: 'TEST-ORD-1',
      address: 'Test Address',
      items: [{ productId: testProductId, quantity: 5, unitSalePrice: 20.0 }],
    });
    testOrderIds.push(order.id);

    expect(order.status).toBe(OrderStatus.PENDING);
    expect(order.deliveredAt).toBeNull();
    expect(order.orderNumber).toBe(`ORD-${order.id}`);

    const productAfter = await productRepo.findOneBy({ id: testProductId });
    expect(productAfter!.stockQuantity).toBe(initialStock - 5);

    expect(order.items[0].unitCost).toBe('10.00');
    expect(order.items[0].unitSalePrice).toBe('20.00');
    expect(order.totalAmount).toBe('100.00');
    expect(order.deliveryCharged).toBe('0.00');
  });

  it('sets deliveredAt when the order transitions to Delivered', async () => {
    const order = await service.create({
      customerName: 'Test Customer',
      phone: '1234567890',
      orderId: 'TEST-DEL',
      address: 'Test Address',
      items: [{ productId: testProductId, quantity: 1, unitSalePrice: 20.0 }],
    });
    testOrderIds.push(order.id);

    const deliveredOrder = await service.deliver(order.id);

    expect(deliveredOrder.status).toBe(OrderStatus.DELIVERED);
    expect(deliveredOrder.deliveredAt).toBeInstanceOf(Date);
    expect(deliveredOrder.confirmedAt).toBeNull();
  });

  it('keeps order item price and cost snapshots after catalog updates', async () => {
    const order = await service.create({
      customerName: 'Test Customer',
      phone: '1234567890',
      orderId: 'TEST-SNAP',
      address: 'Test Address',
      items: [{ productId: testProductId, quantity: 1, unitSalePrice: 18.0 }],
    });
    testOrderIds.push(order.id);

    const productRepository = dataSource.getRepository(Product);
    const product = await productRepository.findOneBy({ id: testProductId });
    product!.costPrice = '99.00';
    product!.defaultSalePrice = '99.00';
    await productRepository.save(product!);

    const reloadedOrder = await service.findOne(order.id);
    expect(reloadedOrder.items[0]).toMatchObject({
      unitCost: '10.00',
      unitSalePrice: '18.00',
    });
  });

  it('cancelling a Pending order releases reserved inventory exactly once', async () => {
    const order = await service.create({
      customerName: 'Test Customer',
      phone: '1234567890',
      orderId: 'TEST-ORD-4',
      address: 'Test Address',
      items: [{ productId: testProductId, quantity: 5, unitSalePrice: 20.0 }],
    });
    testOrderIds.push(order.id);

    const productRepo = dataSource.getRepository(Product);
    let product = await productRepo.findOneBy({ id: testProductId });
    expect(product!.stockQuantity).toBe(95);

    await service.cancel(order.id);

    product = await productRepo.findOneBy({ id: testProductId });
    expect(product!.stockQuantity).toBe(100);

    // Cancel twice should be idempotent
    await service.cancel(order.id);
    product = await productRepo.findOneBy({ id: testProductId });
    expect(product!.stockQuantity).toBe(100);
  });
});
