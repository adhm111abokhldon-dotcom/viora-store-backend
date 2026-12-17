import { readFileSync } from 'node:fs';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { CloudinaryService } from '../src/cloudinary/cloudinary.service.js';
import { hasTestDatabase } from './test-database.js';
import { ObjectId } from 'mongodb';
import { importOrders } from '../src/legacy/importer.js';
import type { LegacyOrder } from '../src/legacy/source.js';

describe.skipIf(!hasTestDatabase)('Viora API (PostgreSQL)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  const api = () => request(app.getHttpServer());
  const images = { uploadImage: vi.fn(), deleteImage: vi.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CloudinaryService)
      .useValue(images)
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.setGlobalPrefix('api');
    await app.init();
    db = app.get(DataSource);
    expect(db.options.migrationsRun).toBe(false);
    await db.runMigrations();
    expect(db.options.synchronize).toBe(false);
    expect(db.migrations.length).toBeGreaterThanOrEqual(5);
    const config = app.get(ConfigService);
    config.set('WINDSOR_API_KEY', 'mock');
    config.set('WINDSOR_FACEBOOK_ACCOUNT_ID', 'mock');
    config.set('WINDSOR_SYNC_START_DATE', '2026-01-01');
    config.set('WINDSOR_AED_TO_USD_RATE', '4');
    expect(await db.showMigrations()).toBe(false);
  }, 30000);

  afterEach(() => vi.unstubAllGlobals());

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await db.query(
      'TRUNCATE products, orders, purchases, ads, windsor_sync_state RESTART IDENTITY CASCADE',
    );
    vi.clearAllMocks();
  });

  const newItem = (name: string, stockQuantity = 10, costPrice = 5) => ({
    name,
    stockQuantity,
    costPrice,
    defaultSalePrice: 20,
  });
  const createProduct = (product: object) =>
    api().post('/api/products').field('data', JSON.stringify({ product }));
  const editProduct = (slug: string, product: object) =>
    api()
      .patch('/api/products/' + slug)
      .field('data', JSON.stringify({ product }));
  async function seedProducts(...items: object[]) {
    for (const item of items) await createProduct(item).expect(201);
  }
  const line = (productId: number, quantity = 1, unitSalePrice = 20) => ({
    productId,
    quantity,
    unitSalePrice,
  });
  async function order(items: object[], extra = {}) {
    const result = await api()
      .post('/api/orders')
      .send({
        customerName: 'Jane',
        address: 'Beirut',
        phone: '1234',
        orderId: 'EXT-1',
        items,
        ...extra,
      })
      .expect(201);
    return result.body;
  }
  async function stock() {
    return (
      await db.query('SELECT "stockQuantity" FROM products ORDER BY id')
    ).map((r: { stockQuantity: number }) => r.stockQuantity);
  }
  const movements = () =>
    db.query(
      'SELECT type, "quantityChange", "productId", "referenceId" FROM inventory_movements ORDER BY id',
    );

  it('GET /api', () => api().get('/api').expect(200).expect('Hello World!'));

  const cards = async (query = '') =>
    (
      await api()
        .get('/api/orders' + query)
        .expect(200)
    ).body.collections;
  const zero = { count: 0, amount: '0.00', deliveryCostTotal: '0.00' };
  const emptyCards = { collected: zero, uncollected: zero };

  it('counts delivered orders once across pages and tracks payment changes', async () => {
    await seedProducts(newItem('A'), newItem('B'));
    await order([line(1, 1, 10.01), line(2, 1, 5.02)], {
      deliveryCharged: 1.11,
      deliveryCost: 3,
    });
    await order([line(1, 1, 2.07)], { orderId: 'second' });
    await order([line(1)], { orderId: 'third' });
    await order([line(1)], { orderId: 'fourth' });
    await api().patch('/api/orders/4/cancel').expect(200);
    expect(await cards()).toEqual(emptyCards);
    for (const id of [1, 2, 3]) {
      await api()
        .patch('/api/orders/' + id + '/deliver')
        .expect(200);
    }
    const collect = (id: number, isPaymentReceived: boolean) =>
      api()
        .patch('/api/orders/' + id)
        .send({ isPaymentReceived })
        .expect(200);
    await collect(1, true);
    await collect(2, true);
    const expected = {
      collected: { count: 2, amount: '18.21', deliveryCostTotal: '7.00' },
      uncollected: { count: 1, amount: '20.00', deliveryCostTotal: '4.00' },
    };
    const page = await api()
      .get('/api/orders?status=delivered&isPaymentReceived=true&page=2&limit=1')
      .expect(200);
    expect(page.body).toMatchObject({
      data: [{ id: 1 }],
      dateBasis: 'createdAt',
      meta: { total: 2, page: 2, limit: 1, totalPages: 2 },
      collections: expected,
    });
    expect(await cards('?status=pending&isPaymentReceived=false')).toEqual(
      expected,
    );
    await collect(1, false);
    expect(await cards()).toEqual({
      collected: { count: 1, amount: '2.07', deliveryCostTotal: '4.00' },
      uncollected: { count: 2, amount: '36.14', deliveryCostTotal: '7.00' },
    });
    await db.query('UPDATE orders SET "deletedAt"=now() WHERE id=1');
    expect(await cards()).toEqual({
      collected: { count: 1, amount: '2.07', deliveryCostTotal: '4.00' },
      uncollected: expected.uncollected,
    });
  });

  describe('legacy order import', () => {
    const productId = new ObjectId();
    const mapping = {
      products: [{ mongoProductId: String(productId), productId: 1 }],
    };
    const legacy = (
      orderNumber: number,
      status: LegacyOrder['status'],
    ): LegacyOrder => ({
      _id: new ObjectId(),
      orderNumber,
      status,
      customer: 'Original',
      phone: '001234',
      createdAt: new Date('2024-01-31T19:59:59.987Z'),
      updatedAt: new Date('2024-02-02T12:00:00.123Z'),
      deliveryCost: 3.25,
      deliveryCharged: 1.5,
      total: 22,
      items: [
        {
          productId,
          name: 'Original name',
          quantity: 2,
          unitPrice: 10.25,
          unitCost: 4.5,
        },
      ],
    });
    const source = (...orders: LegacyOrder[]) => ({
      orders,
      products: [{ _id: productId, productNumber: 99, name: 'Current name' }],
    });
    afterEach(() => vi.unstubAllEnvs());

    it('previews without writing and imports final snapshots once across Dubai midnight', async () => {
      await seedProducts(newItem('A'));
      const native = await order([line(1)]);
      const before = await movements();
      const old = {
        ...legacy(42, 'Delivered'),
        deliveredAt: new Date('2024-01-31T20:00:00.012Z'),
        campaign: { key: 'ignored' },
      };
      const undated = legacy(43, 'Delivered');
      const batch = source(
        old,
        undated,
        legacy(44, 'Cancelled'),
        legacy(45, 'Pending'),
      );
      const preview = await importOrders(db, batch, mapping);
      expect(preview.report).toMatchObject({
        eligible: 3,
        byStatus: { Delivered: 2, Cancelled: 1, Pending: 1 },
        deliveredMissingDeliveredAt: [String(undated._id)],
        byCreationMonthDubai: { '2024-01': { Delivered: 2 } },
      });
      expect(await db.query('SELECT id FROM orders')).toEqual([{ id: 1 }]);
      expect((await importOrders(db, batch, mapping, true)).imported).toBe(3);
      expect((await api().get('/api/orders/1')).body).toEqual(native);
      const imported = (await api().get('/api/orders/2').expect(200)).body;
      expect(imported).toMatchObject({
        orderNumber: 'LEG-42',
        legacyOrderNumber: '42',
        legacyMongoId: String(old._id),
        customerName: 'Original',
        phone: '001234',
        status: 'delivered',
        address: null,
        isPaymentReceived: null,
        ad: null,
        createdAt: old.createdAt.toISOString(),
        deliveredAt: old.deliveredAt.toISOString(),
        updatedAt: old.updatedAt!.toISOString(),
        totalAmount: '22.00',
        deliveryCost: '3.25',
        deliveryCharged: '1.50',
        items: [
          {
            productName: 'Original name',
            productId: 1,
            quantity: 2,
            unitCost: '4.50',
            unitSalePrice: '10.25',
          },
        ],
      });
      expect((await api().get('/api/orders/3')).body.deliveredAt).toBeNull();
      expect((await api().get('/api/orders/4')).body.status).toBe('cancelled');
      const day1 = '?from=2024-01-31&to=2024-01-31';
      const day2 = '?from=2024-02-01&to=2024-02-01';
      expect((await api().get('/api/orders' + day1)).body.meta.total).toBe(3);
      expect((await api().get('/api/orders' + day2)).body.meta.total).toBe(0);
      expect(
        (await api().get('/api/reports' + day1)).body.deliveredWithoutDate,
      ).toBe(1);

      expect(
        (await api().get('/api/reports' + day2)).body.summary.productRevenue,
      ).toBe('0.00');
      expect(
        (await api().get('/api/reports' + day1)).body.summary,
      ).toMatchObject({
        deliveredOrders: 2,
        productRevenue: '41.00',
        profitBeforeAdvertising: '19.50',
        grossUnreceivedAmount: '0.00',
      });
      const gross = async () =>
        (await api().get('/api/reports/collections')).body
          .grossUnreceivedAmount;
      expect(await gross()).toBe('0.00');
      expect(await cards()).toEqual(emptyCards);
      await db.query(
        `INSERT INTO ads ("externalAdId","adName") VALUES ('current','Current')`,
      );
      const patch = (id: number, body: object) =>
        api()
          .patch('/api/orders/' + id)
          .send(body);
      await api()
        .patch('/api/orders/2/legacy-details')
        .send({ adId: 1 })
        .expect(404);
      await patch(2, { status: 'pending' }).expect(400);
      await patch(2, { address: 'discard', adId: 99 }).expect(404);
      await patch(2, {
        orderId: 'REF-2026-12345',
        adId: 1,
        address: 'Beirut',
        customerName: 'Updated',
        phone: '555',
      }).expect(200);
      expect(await cards()).toEqual(emptyCards);
      await patch(2, { isPaymentReceived: false }).expect(200);
      expect(await gross()).toBe('22.00');
      const importedCards = {
        collected: zero,
        uncollected: { count: 1, amount: '22.00', deliveryCostTotal: '3.25' },
      };
      expect(await cards(day1 + '&search=leg-42&adId=1')).toEqual(
        importedCards,
      );
      expect(await cards(day2)).toEqual(emptyCards);
      expect(await cards('?adId=2')).toEqual(emptyCards);
      expect(await cards('?search=Jane')).toEqual(emptyCards);
      await api().delete('/api/orders/4').expect(200);
      expect((await importOrders(db, batch, mapping, true)).imported).toBe(0);
      await api().get('/api/orders/4').expect(404);
      expect((await api().get('/api/orders/2')).body).toEqual({
        ...imported,
        orderId: 'REF-2026-12345',
        ad: expect.objectContaining({ id: 1 }),
        address: 'Beirut',
        customerName: 'Updated',
        phone: '555',
        isPaymentReceived: false,
      });
      await patch(2, { adId: null }).expect(200);
      expect(await cards('?adId=1')).toEqual(emptyCards);
      expect(await cards()).toEqual(importedCards);
      await patch(2, { isPaymentReceived: true }).expect(200);
      expect(await gross()).toBe('0.00');
      expect(await movements()).toEqual(before);
      expect(await stock()).toEqual([9]);
    });

    it('rejects ambiguous, missing, conflicting and mismatched rows', async () => {
      await seedProducts(newItem('A'), newItem('B'));
      const bad = legacy(5, 'Delivered');
      bad.total = 99;
      const other = legacy(5, 'Cancelled');
      other.items[0].productId = new ObjectId();
      const batch = source(bad, other);
      const result = await importOrders(
        db,
        batch,
        {
          products: [
            ...mapping.products,
            { mongoProductId: String(productId), productId: 2 },
          ],
        },
        true,
      );
      expect(result.imported).toBe(0);
      expect(result.report.numberingConflicts).toHaveLength(2);
      expect(result.report.financialDiscrepancies[0]).toMatchObject({
        sourceTotal: 99,
        computedTotal: '22.00',
      });
      expect(result.report.unmatchedProducts.map((p) => p.reason)).toEqual([
        'ambiguous mapping',
        'unmapped product',
      ]);
      expect(await stock()).toEqual([10, 10]);
    });

    it('returns imported delivered stock once and keeps the original snapshot', async () => {
      await seedProducts(newItem('A'));
      await importOrders(db, source(legacy(77, 'Delivered')), mapping, true);
      const original = (await api().get('/api/orders/1')).body;
      const cancel = (reason: string) =>
        api().patch('/api/orders/1/cancel').send({ reason }).expect(200);
      const [first, second] = await Promise.all([
        cancel('Returned'),
        cancel('Returned'),
      ]);
      expect(first.body).toMatchObject({
        status: 'cancelled',
        cancellationReason: 'Returned',
        cancelledAt: expect.any(String),
        items: original.items,
        totalAmount: original.totalAmount,
        legacyMongoId: original.legacyMongoId,
      });
      expect(second.body).toEqual(first.body);
      expect((await cancel('Retry')).body).toEqual(first.body);
      expect(await stock()).toEqual([12]);
      expect(await movements()).toHaveLength(2);
    });

    it('requires reviewed pending quantities and reserves exactly once before cancellation', async () => {
      await seedProducts(newItem('A'));
      const pending = legacy(77, 'Pending');
      const data = source(pending);
      const reserve = (quantity: number) =>
        importOrders(
          db,
          data,
          {
            ...mapping,
            reservePending: [
              {
                mongoOrderId: String(pending._id),
                items: [{ productId: 1, quantity }],
              },
            ],
          },
          true,
        );
      expect((await reserve(1)).imported).toBe(0);
      expect((await reserve(2)).imported).toBe(1);
      expect((await reserve(2)).imported).toBe(0);
      const original = (await api().get('/api/orders/1')).body;
      await api()
        .patch('/api/orders/1')
        .send({ orderId: 'x'.repeat(25) })
        .expect(400);
      const updated = await api()
        .patch('/api/orders/1')
        .send({ orderId: 'changed', address: 'Tripoli', phone: '555' })
        .expect(200);
      expect(updated.body).toEqual({
        ...original,
        orderId: 'changed',
        address: 'Tripoli',
        phone: '555',
      });
      expect(await stock()).toEqual([8]);
      await api().patch('/api/orders/1/cancel').expect(200);
      await api().patch('/api/orders/1/cancel').expect(200);
      expect(await stock()).toEqual([10]);
      expect(
        (await movements()).map(
          (m: { quantityChange: number }) => m.quantityChange,
        ),
      ).toEqual([10, -2, 2]);
    });
  });

  it('removes a $20 line permanently and returns one unit', async () => {
    await seedProducts(newItem('A'), newItem('B'));
    const created = await order([line(2), line(1)]);
    expect(created).toMatchObject({
      id: 1,
      orderNumber: 'ORD-1',
      orderId: 'EXT-1',
      totalAmount: '40.00',
      status: 'pending',
    });
    expect(await stock()).toEqual([9, 9]);
    await api()
      .patch('/api/orders/1')
      .send({ items: [line(1)] })
      .expect(200);
    const fresh = (await api().get('/api/orders/1').expect(200)).body;
    expect(fresh.items).toHaveLength(1);
    expect(fresh.items[0]).toMatchObject({
      productId: 1,
      quantity: 1,
      unitSalePrice: '20.00',
      unitCost: '5.00',
    });
    expect(fresh.totalAmount).toBe('20.00');
    expect(await stock()).toEqual([9, 10]);
    expect((await movements()).slice(2)).toEqual([
      { type: 'order', quantityChange: -1, productId: 1, referenceId: 1 },
      { type: 'order', quantityChange: -1, productId: 2, referenceId: 1 },
      { type: 'order_update', quantityChange: 1, productId: 2, referenceId: 1 },
    ]);
  });

  it('only checks extra reservations and retains costs on pending lines', async () => {
    await seedProducts(newItem('A', 2), newItem('B', 1));
    await order([line(1, 2), line(2)]);
    expect(await stock()).toEqual([0, 0]);
    await api()
      .patch('/api/orders/1')
      .send({ items: [line(1, 2, 21), line(2)] })
      .expect(200);
    expect((await movements()).length).toBe(4);
    await api()
      .patch('/api/orders/1')
      .send({ items: [line(1, 1, 21)] })
      .expect(200);
    expect(await stock()).toEqual([1, 1]);
    await api()
      .patch('/api/orders/1')
      .send({ items: [line(2, 2)] })
      .expect(400);
    expect(await stock()).toEqual([1, 1]);
    await editProduct('a', { costPrice: 7, stockQuantity: 2 }).expect(200);
    await editProduct('b', { costPrice: 9, stockQuantity: 2 }).expect(200);
    await api()
      .patch('/api/orders/1')
      .send({ items: [line(1, 2), line(2)], deliveryCharged: 1.12 })
      .expect(200);
    const fresh = (await api().get('/api/orders/1')).body;
    expect(fresh.totalAmount).toBe('61.12');
    expect(fresh.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ productId: 1, unitCost: '5.00' }),
        expect.objectContaining({ productId: 2, unitCost: '9.00' }),
      ]),
    );
    expect(await stock()).toEqual([1, 1]);
    expect(await movements()).toHaveLength(10);
  });

  it('returns the first persisted image on both paginated and single orders', async () => {
    await seedProducts(newItem('A'), newItem('B'));
    await order([line(1), line(2)]);
    await db.query(`INSERT INTO product_images ("productId","publicId",url,type,"sortOrder") VALUES
      (2,'main','later','main',3),(2,'a','first','detail',0),(2,'b','tie','detail',0)`);
    await order([line(2)]);
    const first = await api().get('/api/orders?limit=1').expect(200);
    expect(first.body.meta).toMatchObject({ total: 2, totalPages: 2 });
    expect(first.body.data).toHaveLength(1);
    expect(first.body.data[0].id).toBe(2);
    const list = await api().get('/api/orders?limit=1&page=2').expect(200);
    expect(list.body.meta).toMatchObject({ total: 2, totalPages: 2 });
    expect(list.body.data).toHaveLength(1);
    const detail = await api().get('/api/orders/1').expect(200);
    expect(list.body.data[0].items).toEqual(detail.body.items);
    expect(detail.body.items).toMatchObject([
      { productId: 1, productImageUrl: null },
      { productId: 2, productImageUrl: 'first' },
    ]);
  });

  it('reads an imported snapshot with Mongo metadata and no surviving product', async () => {
    // Simulate a legacy database variant on the disposable fixture only.
    await db.query('ALTER TABLE orders ADD COLUMN "legacyRecord" jsonb');
    await db.query(
      'ALTER TABLE order_items ALTER COLUMN "productId" DROP NOT NULL',
    );
    try {
      await db.query(`INSERT INTO orders ("orderId","customerName",phone,address,"totalAmount","legacyRecord")
        VALUES ('OLD-1','Old','123','Beirut',20,'{"_id":{"$oid":"507f1f77bcf86cd799439011"},"items":[{"image":"stale"}]}')`);
      await db.query(`INSERT INTO order_items ("orderId","productId","productName",quantity,"unitCost","unitSalePrice")
        VALUES (1,NULL,'Historical',1,5,20)`);
      const detail = (await api().get('/api/orders/1').expect(200)).body;
      expect(detail.items[0]).toMatchObject({
        productName: 'Historical',
        productImageUrl: null,
      });
      expect(detail).not.toHaveProperty('legacyRecord');
      expect(
        (await api().get('/api/orders').expect(200)).body.data[0].items,
      ).toEqual(detail.items);
    } finally {
      await db.query('DELETE FROM order_items WHERE "productId" IS NULL');
      await db.query(
        'ALTER TABLE order_items ALTER COLUMN "productId" SET NOT NULL',
      );
      await db.query('ALTER TABLE orders DROP COLUMN "legacyRecord"');
    }
  });

  it('archives only cancelled orders and restores without moving stock', async () => {
    await seedProducts(newItem('A', 2));
    await db.query(
      `INSERT INTO ads ("externalAdId","adName") VALUES ('test','Test')`,
    );
    await order([line(1, 2)], { adId: 1 });
    await api().delete('/api/orders/1').expect(400);
    await api().patch('/api/orders/1/cancel').expect(200);
    const ledger = () =>
      db.query('SELECT * FROM inventory_movements ORDER BY id');
    const before = await ledger();
    expect(await stock()).toEqual([2]);
    const remove = () =>
      api().delete('/api/orders/1').expect(200, { id: 1, deleted: true });
    await Promise.all([remove(), remove()]);
    await api().get('/api/orders/1').expect(404);
    await api().patch('/api/orders/1/cancel').expect(404);
    expect((await api().get('/api/orders')).body.meta.total).toBe(0);
    const summary = async () =>
      (await api().get('/api/reports?range=max').expect(200)).body.summary;
    expect(await summary()).toMatchObject({
      totalOrders: 0,
      cancelledOrders: 0,
      grossUnreceivedAmount: '0.00',
    });
    const ads = (
      await api().get('/api/advertising-performance?range=max').expect(200)
    ).body;
    expect(ads.summary.linkedOrders).toBe(0);
    expect(ads.data[0].linkedOrders).toEqual([]);
    expect(await ledger()).toEqual(before);
    const restore = () =>
      api()
        .patch('/api/orders/1/restore')
        .expect(200, { id: 1, deleted: false });
    await Promise.all([restore(), restore()]);
    const response = await api().get('/api/orders/1').expect(200);
    expect(response.body.status).toBe('cancelled');
    expect(response.body.items[0].productImageUrl).toBeNull();
    expect(await ledger()).toEqual(before);
    expect(await stock()).toEqual([2]);
    expect(await summary()).toMatchObject({
      totalOrders: 1,
      cancelledOrders: 1,
      deliveredOrders: 0,
      productRevenue: '0.00',
    });
  });

  it('collects and undoes collection without changing any other order field, dates, profit or inventory', async () => {
    await seedProducts(newItem('A'));
    await order([line(1)], { deliveryCharged: 2 });
    await order([line(1, 2)]);
    await order([line(1)]);
    await api().patch('/api/orders/1/deliver').expect(200);
    await api().patch('/api/orders/2/deliver').expect(200);
    await api().delete('/api/orders/1').expect(400);
    await api().patch('/api/orders/1/restore').expect(400);
    const report = async () =>
      (await api().get('/api/reports?range=max').expect(200)).body;
    const initial = await report();
    expect(initial.summary.grossUnreceivedAmount).toBe('62.00');
    expect((await api().get('/api/orders?limit=1')).body.data).toHaveLength(1);
    const read = async () =>
      (await api().get('/api/orders/1').expect(200)).body;
    const original = await read();
    const history = await movements();
    for (const paid of [true, true, false]) {
      await api()
        .patch('/api/orders/1')
        .send({ isPaymentReceived: paid })
        .expect(200);
      expect(await read()).toEqual({ ...original, isPaymentReceived: paid });
      const current = await report();
      expect(current.financials).toEqual(initial.financials);
      expect(current.summary.grossUnreceivedAmount).toBe(
        paid ? '40.00' : '62.00',
      );
      expect(await movements()).toEqual(history);
      expect(await stock()).toEqual([6]);
    }
  });

  it('serializes competing cancellation routes and reverses stock exactly once', async () => {
    await seedProducts(newItem('A', 2));
    await order([line(1, 2)]);
    await Promise.all([
      api().patch('/api/orders/1/cancel').expect(200),
      api().patch('/api/orders/1').send({ status: 'cancelled' }).expect(200),
    ]);
    await api().patch('/api/orders/1/cancel').expect(200);
    await api().patch('/api/orders/1/deliver').expect(400);
    expect((await api().get('/api/orders/1')).body.status).toBe('cancelled');
    expect(await stock()).toEqual([2]);
    expect((await movements()).slice(2)).toEqual([
      { productId: 1, referenceId: 1, type: 'order_cancel', quantityChange: 2 },
    ]);
  });

  it('serializes delivery and cancellation with one stock release', async () => {
    await seedProducts(newItem('A'));
    await order([line(1)]);
    const results = await Promise.all([
      api().patch('/api/orders/1/deliver'),
      api().patch('/api/orders/1/cancel'),
    ]);
    expect([200, 400]).toContain(results[0].status);
    expect(results[1].status).toBe(200);
    expect((await api().get('/api/orders/1')).body.status).toBe('cancelled');
    expect(await stock()).toEqual([10]);
    expect(await movements()).toHaveLength(3);
  });

  it('rejects mixed fields and null, sets deliveredAt once and separates delivered contact edits from payment', async () => {
    await seedProducts(newItem('A'));
    await order([line(1)]);
    for (const body of [
      { customerName: null },
      { items: null },
      { deliveryCharged: null },
      { status: 'delivered', orderId: 'lost' },
    ]) {
      await api().patch('/api/orders/1').send(body).expect(400);
    }
    await api()
      .patch('/api/orders/1/deliver')
      .send({ address: 'ignored' })
      .expect(400);
    await api()
      .patch('/api/orders/1/cancel')
      .send({ orderId: 'ignored' })
      .expect(400);
    const { body } = await api().patch('/api/orders/1/deliver').expect(200);
    expect(body.deliveredAt).toBeTruthy();
    await api()
      .patch('/api/orders/1')
      .send({ status: 'delivered' })
      .expect(400);
    const before = await movements();
    for (const forbidden of [
      { orderId: '' },
      { items: [line(1, 2)] },
      { quantity: 2 },
      { unitSalePrice: 1 },
      { unitCost: 1 },
      { deliveryCost: 2 },
      { deliveryCharged: 2 },
      { adId: 0 },
      { status: 'cancelled' },
      { isPaymentReceived: true },
      { totalAmount: 0 },
    ]) {
      await api()
        .patch('/api/orders/1')
        .send({ customerName: 'Rejected', ...forbidden })
        .expect(400);
    }
    await api()
      .patch('/api/orders/1')
      .send({ status: 'cancelled' })
      .expect(400);
    const contact = {
      orderId: 'edited',
      customerName: 'Sam',
      phone: '555',
      address: 'Tripoli',
    };
    const changed = await api()
      .patch('/api/orders/1')
      .send(contact)
      .expect(200);
    expect(changed.body).toEqual({ ...body, ...contact });
    expect(await movements()).toEqual(before);
    expect(await stock()).toEqual([9]);
    await api()
      .patch('/api/orders/1/cancel')
      .send({ reason: '  ' })
      .expect(400);
    await api()
      .patch('/api/orders/1')
      .send({ isPaymentReceived: true })
      .expect(200);
    expect((await api().get('/api/orders/1')).body).toMatchObject({
      status: 'delivered',
      deliveredAt: body.deliveredAt,
      isPaymentReceived: true,
      orderId: 'edited',
    });
    expect(await stock()).toEqual([9]);
    expect(await movements()).toHaveLength(2);
  });

  it('validates prices and stock and generates unique identities even for simultaneous namesakes', async () => {
    for (const product of [
      {},
      { name: ' ' },
      { costPrice: 1.123 },
      { costPrice: -1 },
      { defaultSalePrice: 10.001 },
      { stockQuantity: -1 },
      { stockQuantity: 0.5 },
      { slug: 'mine' },
    ]) {
      await createProduct(
        Object.keys(product).length ? { ...newItem('A'), ...product } : {},
      ).expect(400);
    }
    const pair = await Promise.all(
      [1, 2].map(() =>
        createProduct({ ...newItem('A', 0), isVisible: true }).expect(201),
      ),
    );
    expect(new Set(pair.map((r) => r.body.slug))).toEqual(
      new Set(['a', 'a-2']),
    );
    for (const { body } of pair)
      expect(body).toMatchObject({
        productNumber: 'PRD-' + body.id,
        isVisible: true,
        isAvailable: false,
      });
    await editProduct('a', { costPrice: null }).expect(400);
    expect(await movements()).toEqual([]);
    for (const url of ['/api/purchases', '/api/purchases/1'])
      await api().get(url).expect(404);
    await api().post('/api/purchases').expect(404);
    await api().delete('/api/purchases/1').expect(404);
  });

  it('archives after delivery, retaining images, snapshots and readable stock returns', async () => {
    images.uploadImage.mockResolvedValueOnce({
      public_id: 'img',
      secure_url: 'https://example.test/img',
    });
    await api()
      .post('/api/products')
      .field(
        'data',
        JSON.stringify({
          product: { ...newItem('A'), isVisible: true },
          images: { additions: [{ fileIndex: 0, type: 'main', sortOrder: 0 }] },
        }),
      )
      .attach('files', Buffer.from('sample'), 'a.jpg')
      .expect(201);
    await order([line(1, 2)]);
    await api().delete('/api/products/a').expect(409);
    await api().patch('/api/orders/1/deliver').expect(200);
    await editProduct('a', { costPrice: 9.75 }).expect(200);
    await db.query(
      `INSERT INTO inventory_movements ("productId",type,"quantityChange","referenceId") VALUES(1,'purchase',1,88)`,
    );
    const previous = await movements();
    for (let i = 0; i < 2; i++)
      await api()
        .delete('/api/products/a')
        .expect(200, { id: 1, archived: true });
    expect(await movements()).toEqual(previous);
    expect((await api().get('/api/products')).body.meta.total).toBe(0);
    for (const url of [
      '/api/products/storefront',
      '/api/products/search?name=A',
      '/api/inventory',
    ])
      await api().get(url).expect(200, []);
    for (const url of ['/api/products/a', '/api/products/storefront/a'])
      await api().get(url).expect(404);
    await editProduct('a', { stockQuantity: 50 }).expect(404);
    expect((await api().get('/api/orders/1')).body.items[0]).toMatchObject({
      productId: 1,
      unitCost: '5.00',
      productImageUrl: 'https://example.test/img',
    });
    for (let i = 0; i < 2; i++)
      await api().patch('/api/orders/1/cancel').expect(200);
    expect(await stock()).toEqual([10]);
    expect(
      (await api().get('/api/inventory/movements?productId=1')).body.data,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'purchase',
          product: expect.objectContaining({ name: 'A', isAvailable: false }),
        }),
      ]),
    );
    await api().get('/api/inventory').expect(200, []);
    await api()
      .post('/api/orders')
      .send({
        customerName: 'T',
        orderId: 'EXT',
        phone: '123',
        address: 'A',
        items: [line(1)],
      })
      .expect(404);
    expect(images.deleteImage).not.toHaveBeenCalled();
    expect((await createProduct(newItem('A')).expect(201)).body.slug).toBe(
      'a-2',
    );
  });

  it('values all active units at current cost independently of catalog filters', async () => {
    const summary = async () =>
      (await api().get('/api/inventory/summary').expect(200)).body;
    expect((await summary()).stockValue).toBe('0.00');
    await seedProducts(
      newItem('A', 11, 1.23),
      newItem('B', 10, 0.09),
      newItem('C', 0, 100),
    );
    const list = async (filter: string) =>
      (
        await api()
          .get('/api/products?limit=1&' + filter)
          .expect(200)
      ).body;
    expect((await list('stockStatus=in_stock')).data[0].name).toBe('A');
    expect(
      (await list('stockStatus=low_stock&search=PRD-2')).data[0].name,
    ).toBe('B');
    expect((await list('stockStatus=out_of_stock')).data[0].name).toBe('C');
    await api().get('/api/products?stockStatus=invalid').expect(400);
    expect(await summary()).toEqual({
      products: 3,
      units: 21,
      lowStock: 1,
      outOfStock: 1,
      stockValue: '14.43',
    });
    await order([line(1)]);
    await editProduct('a', { costPrice: 2.75 }).expect(200);
    await api().delete('/api/products/b').expect(200);
    expect(await summary()).toEqual({
      products: 2,
      units: 10,
      lowStock: 1,
      outOfStock: 1,
      stockValue: '27.50',
    });
  });

  it('serializes reservation against archive', async () => {
    await seedProducts(newItem('A'));
    const [reserved, archived] = await Promise.all([
      api()
        .post('/api/orders')
        .send({
          customerName: 'T',
          orderId: 'EXT',
          phone: '123',
          address: 'A',
          items: [line(1)],
        }),
      api().delete('/api/products/a'),
    ]);
    expect([
      [201, 409],
      [404, 200],
    ]).toContainEqual([reserved.status, archived.status]);
    expect(await stock()).toEqual([reserved.status === 201 ? 9 : 10]);
    expect((await api().get('/api/orders')).body.meta.total).toBe(
      reserved.status === 201 ? 1 : 0,
    );
  });

  it('sets absolute stock independently of visibility and purchase history', async () => {
    await seedProducts(newItem('A'));
    const before = await movements();
    const setStock = (stockQuantity: unknown) =>
      api()
        .patch('/api/products/a')
        .field('data', JSON.stringify({ product: { stockQuantity } }));
    for (const invalid of [-1, 1.5, null, '3', true, 2147483648]) {
      await setStock(invalid).expect(400);
    }
    expect(await stock()).toEqual([10]);
    for (const quantity of [0, 7, 7]) {
      const { body } = await setStock(quantity).expect(200);
      expect(body).toMatchObject({
        stockQuantity: quantity,
        isAvailable: quantity > 0,
      });
      expect((await api().get('/api/products/a')).body).toMatchObject({
        stockQuantity: quantity,
        isAvailable: quantity > 0,
        isVisible: false,
        costPrice: '5.00',
      });
    }
    expect((await movements()).slice(before.length)).toMatchObject([
      { type: 'manual_adjustment', quantityChange: -10 },
      { type: 'manual_adjustment', quantityChange: 7 },
    ]);
    expect(await db.query('SELECT id FROM purchases')).toEqual([]);
    await order([line(1)]);
    expect(await stock()).toEqual([6]);
  });

  it('separates admin and storefront, applies slug changes and rejects missing multipart data', async () => {
    await api()
      .post('/api/products')
      .send({ name: 'A', stockQuantity: 42 })
      .expect(400);
    await seedProducts(newItem('A'));
    await api().get('/api/products/storefront/a').expect(404);
    expect((await api().get('/api/products/a')).body.stockQuantity).toBe(10);
    await api()
      .patch('/api/products/a')
      .field(
        'data',
        JSON.stringify({ product: { slug: 'new-a', isVisible: true } }),
      )
      .expect(200);
    const { body } = await api()
      .get('/api/products/storefront/new-a')
      .expect(200);
    expect(body).not.toHaveProperty('costPrice');
    expect(body).not.toHaveProperty('stockQuantity');
    await api().get('/api/products/a').expect(404);
  });

  it('reports the permanent deletion after delivery, excluding pending and cancelled orders', async () => {
    await seedProducts(newItem('A'), newItem('B'));
    await order([line(1), line(2)]);
    await api()
      .patch('/api/orders/1')
      .send({ items: [line(1)] })
      .expect(200);
    await api()
      .patch('/api/orders/1')
      .send({ status: 'delivered' })
      .expect(200);
    await order([line(2)]);
    await order([line(2)]);
    await api().patch('/api/orders/3/cancel').expect(200);
    const products = (
      await api().get('/api/reports/top-products?range=max').expect(200)
    ).body;
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({
      productId: 1,
      unitsSold: 1,
      revenue: '20.00',
      cost: '5.00',
      profit: '11.00',
    });
    expect(
      (await api().get('/api/reports?range=max')).body.summary,
    ).toMatchObject({
      productRevenue: '20.00',
      deliveredOrders: 1,
      pendingOrders: 1,
      cancelledOrders: 1,
      unreceivedOrders: 1,
      grossUnreceivedAmount: '20.00',
    });
  });

  it('matches daily and monthly sales to delivered creation dates across Dubai midnight', async () => {
    await seedProducts(newItem('A'));
    for (const price of [10, 20, 30, 40, 50]) {
      await order([line(1, 1, price)], { deliveryCost: 2, deliveryCharged: 1 });
    }
    for (const id of [1, 2, 3])
      await api()
        .patch('/api/orders/' + id + '/deliver')
        .expect(200);
    await api().patch('/api/orders/4/cancel').expect(200);
    await db.query(`UPDATE orders SET "createdAt"=CASE
      WHEN id=1 THEN timestamp '2024-01-31 19:59:59.999'
      WHEN id=3 THEN timestamp '2024-02-01 20:00:00'
      ELSE timestamp '2024-01-31 20:00:00' END,
      "deliveredAt"=CASE WHEN id=1 THEN timestamp '2024-03-15 09:00' END`);
    const dates = () =>
      db.query('SELECT id,"createdAt","deliveredAt" FROM orders ORDER BY id');
    const original = await dates();
    const range = '?from=2024-01-31&to=2024-02-02';
    const get = async (path: string) =>
      (
        await api()
          .get('/api/reports' + path + range)
          .expect(200)
      ).body;
    const report = await get('');
    expect(report).toMatchObject({
      dateBasis: 'createdAt',
      deliveredWithoutDate: 2,
      summary: {
        deliveredOrders: 3,
        productRevenue: '60.00',
        customerTotal: '63.00',
        profitBeforeAdvertising: '42.00',
      },
    });
    const days = await get('/sales-by-day');
    const months = await get('/sales-by-month');
    expect(days).toMatchObject([
      { date: '2024-01-31', productRevenue: '10.00' },
      { date: '2024-02-01', productRevenue: '20.00' },
      { date: '2024-02-02', productRevenue: '30.00' },
    ]);
    expect(months).toMatchObject([
      { date: '2024-01', deliveredOrders: 1, profitBeforeAdvertising: '4.00' },
      { date: '2024-02', deliveredOrders: 2, profitBeforeAdvertising: '38.00' },
    ]);
    for (const series of [days, months]) {
      for (const key of [
        'productRevenue',
        'customerTotal',
        'productProfit',
        'profitBeforeAdvertising',
        'netProfitAfterAdvertising',
      ]) {
        expect(
          series
            .reduce(
              (sum: number, row: Record<string, string>) =>
                sum + Number(row[key]),
              0,
            )
            .toFixed(2),
        ).toBe(report.summary[key]);
      }
    }
    expect(await dates()).toEqual(original);
  });

  it('uses Dubai half-open days, delivered profit, creation cohorts and independent payment status', async () => {
    await seedProducts(newItem('A', 10, 3.25));
    await order([line(1, 2, 10.15)], {
      deliveryCost: 4.01,
      deliveryCharged: 1.11,
    });
    await api().patch('/api/orders/1/deliver').expect(200);
    // Creation just before Dubai midnight and delivery at midnight.
    await db.query(
      `UPDATE orders SET "createdAt"='2026-03-28 19:59:59.999999', "deliveredAt"='2026-03-28 20:00:00' WHERE id=1`,
    );
    const day = '?from=2026-03-29&to=2026-03-29';
    const before = '?from=2026-03-28&to=2026-03-28';
    expect((await api().get('/api/orders' + before)).body.meta.total).toBe(1);
    expect((await api().get('/api/orders' + day)).body.meta.total).toBe(0);
    const report = (
      await api()
        .get('/api/reports' + before)
        .expect(200)
    ).body;
    expect(
      (
        await api()
          .get('/api/reports' + day)
          .expect(200)
      ).body,
    ).toMatchObject({
      delivered: 0,
      summary: {
        deliveredOrders: 0,
        productRevenue: '0.00',
        grossUnreceivedAmount: '21.41',
      },
    });
    expect(report).toMatchObject({
      delivered: 1,
      collectionsDateBasis: 'deliveredAt',
      dateBasis: 'createdAt',
      orderStatusDateBasis: 'createdAt',
      summary: {
        deliveredOrders: 1,
        productRevenue: '20.30',
        productCost: '6.50',
        deliveryCost: '4.01',
        deliveryCharged: '1.11',
        customerTotal: '21.41',
        productProfit: '9.79',
        profitBeforeAdvertising: '10.90',
        grossUnreceivedAmount: '0.00',
        unreceivedOrders: 0,
      },
    });
    expect(
      (await api().get('/api/reports/sales-by-day' + before)).body[0],
    ).toMatchObject({
      date: '2026-03-28',
      sales: '21.41',
      productProfit: '9.79',
      profitBeforeAdvertising: '10.90',
      dateBasis: 'createdAt',
    });
    expect(
      (await api().get('/api/reports/collections')).body.grossUnreceivedAmount,
    ).toBe('21.41');
    await api()
      .patch('/api/orders/1')
      .send({ isPaymentReceived: true })
      .expect(200);
    expect(
      (await api().get('/api/reports/collections')).body.grossUnreceivedAmount,
    ).toBe('0.00');
    expect((await api().get('/api/reports' + before)).body.financials).toEqual(
      report.financials,
    );
    expect(await stock()).toEqual([8]);
    expect(await movements()).toHaveLength(2);
    await db.query(
      `UPDATE orders SET "deliveredAt"='2026-03-29 20:00:00' WHERE id=1`,
    );
    expect(
      (await api().get('/api/reports' + day)).body.summary.deliveredOrders,
    ).toBe(0);
  });

  it('reconciles full-filter ad totals with product reports, uses creation dates and equal per-unit delivery', async () => {
    await db.query(
      `INSERT INTO ads ("externalAdId","adName","campaignId","campaignName") VALUES ('first','Serum 1','a','Winter'),('second','Serum 2','b','Summer'),('other','Mask',null,null)`,
    );
    await db.query(`INSERT INTO windsor_ad_daily_spend ("adId",date,amount) VALUES
      (1,'2026-01-01',5),(1,'2026-01-02',5.01),(2,'2026-01-02',4),(3,'2025-12-01',12)`);
    await seedProducts(newItem('A', 10, 5), newItem('B', 10, 3));
    await order([line(1, 2, 10), line(2, 1, 40)], {
      deliveryCost: 4.01,
      deliveryCharged: 2,
      adId: 1,
    });
    await order([line(1, 1, 10)], {
      deliveryCost: 2,
      deliveryCharged: 0,
      adId: 1,
    });
    await order([line(2)], { adId: 2 });
    await api().patch('/api/orders/1/deliver').expect(200);
    await api().patch('/api/orders/2/deliver').expect(200);
    await db.query(
      `UPDATE orders SET "createdAt"='2026-01-01 10:00', "deliveredAt"=CASE WHEN id=1 THEN timestamp '2026-01-02 13:00' END`,
    );
    const adList = (
      await api().get('/api/ads?search=Serum&limit=1').expect(200)
    ).body;
    expect(adList.summary).toMatchObject({
      adCount: 2,
      deliveredOrdersCount: 2,
      ordersProfit: '47.99',
      totalSpend: '14.01',
      netProfit: '33.98',
    });
    expect((await api().get('/api/ads/1').expect(200)).body.ordersProfit).toBe(
      '47.99',
    );
    const period = '?from=2026-01-01&to=2026-01-02';
    const result = (
      await api()
        .get(
          '/api/advertising-performance' + period + '&adsLimit=1&search=Serum',
        )
        .expect(200)
    ).body;
    expect(result.data).toHaveLength(1);
    expect(result.campaigns).toMatchObject([
      { campaignName: 'Winter', adCount: 1, advertisingSpend: '10.01' },
      { campaignName: 'Summer', adCount: 1, advertisingSpend: '4.00' },
    ]);
    expect(result.meta.total).toBe(2);
    expect(result.summary).toMatchObject({
      adCount: 2,
      linkedOrders: 3,
      deliveredOrders: 2,
      pendingOrders: 1,
      productRevenue: '70.00',
      productCost: '18.00',
      actualDeliveryCost: '6.01',
      deliveryCharged: '2.00',
      productProfit: '45.99',
      profitBeforeAdvertising: '47.99',
      advertisingSpend: '14.01',
      allocatedAdvertisingSpend: '10.01',
      unallocatedAdvertisingSpend: '4.00',
      netProfitAfterAdvertising: '33.98',
    });
    const daily = (
      await api()
        .get('/api/advertising-performance/1' + period)
        .expect(200)
    ).body;
    expect(daily.dailyData[1]).toMatchObject({
      deliveredOrders: 0,
      advertisingSpend: '5.01',
    });
    expect(daily.dailyData[0]).toMatchObject({
      deliveredOrders: 2,
      productRevenue: '70.00',
      productProfit: '45.99',
    });
    const report = (
      await api()
        .get('/api/reports/product-performance' + period)
        .expect(200)
    ).body;
    const shared = [
      expect.objectContaining({
        productId: 1,
        allocatedDeliveryCost: '4.68',
        allocatedAdvertisingSpend: '5.01',
      }),
      expect.objectContaining({
        productId: 2,
        allocatedDeliveryCost: '1.33',
        allocatedAdvertisingSpend: '5.00',
      }),
    ];
    expect(report.byUnits).toEqual(expect.arrayContaining(shared));
    expect(daily.products).toEqual(expect.arrayContaining(shared));
    expect(daily.linkedOrders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 1, allocatedAdvertisingSpend: '7.51' }),
        expect.objectContaining({ id: 2, allocatedAdvertisingSpend: '2.50' }),
      ]),
    );
    const day2 = (
      await api()
        .get(
          '/api/advertising-performance?from=2026-01-02&to=2026-01-02&search=Serum',
        )
        .expect(200)
    ).body;
    expect(day2.summary).toMatchObject({
      deliveredOrders: 0,
      linkedOrders: 0,
      advertisingSpend: '9.01',
    });
    const emptyPage = (
      await api()
        .get(
          '/api/advertising-performance?range=max&adsPage=5&adsLimit=1&search=Serum',
        )
        .expect(200)
    ).body;
    expect(emptyPage.data).toHaveLength(0);
    expect(emptyPage.summary).toEqual(result.summary);
    await api()
      .patch('/api/orders/1')
      .send({ isPaymentReceived: true })
      .expect(200);
    const original = (await api().get('/api/orders/1')).body;
    const cancelled = (
      await api()
        .patch('/api/orders/1/cancel')
        .send({ reason: ' Returned ' })
        .expect(200)
    ).body;
    expect(cancelled).toMatchObject({
      cancellationReason: 'Returned',
      deliveredAt: original.deliveredAt,
      isPaymentReceived: true,
      items: original.items,
      totalAmount: original.totalAmount,
    });
    await api().patch('/api/orders/2/cancel').expect(200);
    expect(await cards(period)).toEqual(emptyCards);
    expect(
      (await api().get('/api/orders' + period + '&status=cancelled')).body.meta
        .total,
    ).toBe(2);
    expect(
      (await api().get('/api/reports' + period)).body.summary,
    ).toMatchObject({
      deliveredOrders: 0,
      cancelledOrders: 2,
      productRevenue: '0.00',
      grossUnreceivedAmount: '0.00',
    });
    const after = (
      await api().get('/api/advertising-performance' + period + '&search=Serum')
    ).body;
    expect(after.summary).toMatchObject({
      linkedOrders: 1,
      cancelledOrders: 2,
      deliveredOrders: 0,
      productRevenue: '0.00',
      profitBeforeAdvertising: '0.00',
      advertisingSpend: '14.01',
      netProfitAfterAdvertising: '-14.01',
    });
    const detail = (await api().get('/api/advertising-performance/1' + period))
      .body;
    expect(
      detail.linkedOrders.every(
        (o: { status: string }) => o.status !== 'cancelled',
      ),
    ).toBe(true);
    expect(
      (await api().get('/api/ads?search=Serum')).body.summary,
    ).toMatchObject({
      deliveredOrdersCount: 0,
      ordersProfit: '0.00',
      totalSpend: '14.01',
    });
    expect(await stock()).toEqual([10, 9]);
  });

  const adSpend = (spend: number, date = '2026-02-01') => ({
    ad_id: 'ad-1',
    ad_name: 'First',
    account_currency: 'AED',
    date,
    spend,
    status: 'ACTIVE',
    effective_status: 'ACTIVE',
  });
  const sync = () => api().post('/api/ads/sync').expect(201);
  const readSpend = () =>
    db.query(
      'SELECT "adId",date::text,amount FROM windsor_ad_daily_spend ORDER BY date',
    );
  it('upserts revised AED spend once, keeps absent dates and publishes completion metadata', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: [adSpend(40), adSpend(8, '2026-02-02')],
          complete: true,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ data: [adSpend(44)] }, { status: 206 }),
      )
      .mockResolvedValueOnce(Response.json({ data: [adSpend(44)] }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await sync()).body.coverage).toBe('complete');
    const revised = (await sync()).body;
    expect(revised).toMatchObject({
      syncedAds: 1,
      skippedAsStale: false,
      coverage: 'partial',
      todayMayBePartial: true,
    });
    expect(revised.data[0].totalSpend).toBe('13.00');
    expect((await api().get('/api/ads/sync-status')).body).toMatchObject({
      lastSyncedAt: revised.syncedAt,
      coverage: 'partial',
      todayMayBePartial: true,
    });
    expect((await sync()).body.coverage).toBe('unknown');
    expect(await readSpend()).toEqual([
      { adId: 1, date: '2026-02-01', amount: '11.00' },
      { adId: 1, date: '2026-02-02', amount: '2.00' },
    ]);
    expect((await db.query('SELECT "totalSpend" FROM ads'))[0].totalSpend).toBe(
      '13.00',
    );
  });

  it('ignores an older Windsor response that finishes after a newer commit', async () => {
    let finishSlow!: (response: Response) => void;
    let signalStart!: () => void;
    const slow = new Promise<Response>((resolve) => {
      finishSlow = resolve;
    });
    const started = new Promise<void>((resolve) => {
      signalStart = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementationOnce(() => {
          signalStart();
          return slow;
        })
        .mockResolvedValueOnce(Response.json({ data: [adSpend(60)] })),
    );
    const older = sync().then((r) => r.body);
    await started;
    const latest = (await sync()).body;
    finishSlow(Response.json({ data: [adSpend(20)] }));
    expect(await older).toMatchObject({
      skippedAsStale: true,
      syncedAds: 0,
      lastSyncedAt: latest.syncedAt,
    });
    expect(await readSpend()).toEqual([
      { adId: 1, date: '2026-02-01', amount: '15.00' },
    ]);
  });

  it('allows just one reservation of the last unit and rolls back the losing order', async () => {
    await seedProducts(newItem('A', 1));
    const create = () =>
      api()
        .post('/api/orders')
        .send({
          customerName: 'Test',
          orderId: 'EXT',
          phone: '123',
          address: 'Beirut',
          items: [line(1)],
        });
    const responses = await Promise.all([create(), create()]);
    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 400,
    ]);
    expect((await api().get('/api/orders')).body.meta.total).toBe(1);
    expect(await movements()).toHaveLength(2);
    expect(await stock()).toEqual([0]);
  });

  it('distinguishes a confirmed arithmetic mismatch from ambiguous line evidence without repairing it', async () => {
    await seedProducts(newItem('A'), newItem('B'));
    await order([line(1), line(2)]);
    const audit = readFileSync(
      new URL('../docs/audit-order-totals.sql', import.meta.url),
      'utf8',
    );
    expect(await db.query(audit)).toHaveLength(0);
    await db.query('UPDATE orders SET "totalAmount"=20 WHERE id=1');
    const [row] = await db.query(audit);
    expect(row).toMatchObject({
      confirmed_total_mismatch: true,
      difference: '20.00',
      suspected_extra_item_ids: [1, 2],
      matching_stock_release_found: false,
    });
    expect((await api().get('/api/orders/1')).body.totalAmount).toBe('20.00');
  });

  it('localizes public fields without rewriting canonical data or making stock movements', async () => {
    const url = '/api/products/storefront';
    await seedProducts({
      ...newItem('A'),
      isVisible: true,
      nameAr: 'عربي',
      nameEn: 'English',
      description: 'Legacy',
      descriptionAr: 'وصف',
      benefitsEn: 'Benefit',
      seoTitleAr: 'عنوان',
      seoTitleEn: 'Title',
      seoDescriptionEn: 'Summary',
      ingredientsAr: 'مكونات',
    });
    const before = await movements();
    for (const suffix of ['', '?lang=en']) {
      const { body } = await api()
        .get(url + '/a' + suffix)
        .expect(200);
      expect(body).toMatchObject({
        name: 'English',
        description: 'Legacy',
        ingredients: 'مكونات',
        seoTitle: 'Title',
        skinConcerns: [],
        category: null,
        isBestSeller: false,
        isFeatured: false,
        sortOrder: 0,
      });
      for (const key of ['costPrice', 'stockQuantity', 'nameAr', 'isVisible'])
        expect(body).not.toHaveProperty(key);
    }
    const ar = {
      name: 'عربي',
      description: 'وصف',
      benefits: 'Benefit',
      seoTitle: 'عنوان',
      seoDescription: 'Summary',
    };
    expect((await api().get(url + '/a?lang=ar')).body).toMatchObject(ar);
    const list = (await api().get(url + '?lang=ar')).body;
    expect(list).toMatchObject([ar]);
    expect(list[0]).not.toHaveProperty('costPrice');
    await editProduct('a', { nameAr: ' ', seoTitleAr: null }).expect(200);
    expect((await api().get(url + '/a?lang=ar')).body).toMatchObject({
      name: 'English',
      seoTitle: 'Title',
    });
    await editProduct('a', { nameEn: null }).expect(200);
    expect((await api().get(url + '/a?lang=ar')).body.name).toBe('A');
    expect((await api().get('/api/products/a')).body).toMatchObject({
      name: 'A',
      description: 'Legacy',
      nameEn: null,
      slug: 'a',
    });
    expect(await movements()).toEqual(before);
  });

  it('filters and sorts only visible active products and preserves stock edits', async () => {
    const meta = {
      brand: 'Viora',
      category: 'cream',
      skinConcerns: ['hydration', 'glow'],
      isFeatured: true,
      isBestSeller: true,
      sortOrder: 5,
    };
    await seedProducts(
      { ...newItem('A'), ...meta, isVisible: true },
      { ...newItem('B'), ...meta },
      { ...newItem('C'), isVisible: true },
      { ...newItem('D'), ...meta, isVisible: true },
    );
    const url = '/api/products/storefront';
    const query =
      '?brand=Viora&category=cream&concern=glow&featured=true&bestSeller=true';
    await api()
      .get(url + '/b')
      .expect(404);
    await db.query('UPDATE products SET "createdAt"=$1', ['2025-01-01']);
    expect(
      (await api().get(url)).body.map((p: { slug: string }) => p.slug),
    ).toEqual(['d', 'a', 'c']);
    await api().delete('/api/products/d').expect(200);
    await api()
      .get(url + '/d?lang=ar')
      .expect(404);
    expect((await api().get(url + query)).body).toMatchObject([
      { ...meta, name: 'A' },
    ]);
    for (const q of [
      'brand=Else',
      'category=mask',
      'concern=pigmentation',
      'featured=false',
      'bestSeller=false',
    ])
      expect(
        (await api().get(url + '?' + q)).body.some(
          (p: { slug: string }) => p.slug === 'a',
        ),
      ).toBe(false);
    const before = await movements();
    const { body } = await editProduct('a', {
      name: 'Updated',
      brand: 'Changed',
      defaultSalePrice: 12,
      costPrice: 3,
      stockQuantity: 7,
      size: 50,
      sizeUnit: 'ml',
      isVisible: false,
      category: null,
      skinConcerns: [],
      isFeatured: false,
      sortOrder: 0,
    }).expect(200);
    expect(body).toMatchObject({
      slug: 'a',
      name: 'Updated',
      brand: 'Changed',
      defaultSalePrice: '12.00',
      costPrice: '3.00',
      stockQuantity: 7,
      size: '50',
      isVisible: false,
      category: null,
      skinConcerns: [],
      isFeatured: false,
      sortOrder: 0,
    });
    expect((await movements()).slice(before.length)).toMatchObject([
      { type: 'manual_adjustment', quantityChange: -3 },
    ]);
  });

  it('rejects invalid storefront metadata and query parameters', async () => {
    for (const change of [
      { category: 'bad' },
      { skinConcerns: ['bad'] },
      { skinConcerns: ['glow', 'glow'] },
      { sortOrder: -1 },
      { sortOrder: 0.5 },
      { isFeatured: 'true' },
      { isBestSeller: null },
      { seoTitleEn: 'a'.repeat(71) },
      { seoDescriptionAr: 'a'.repeat(181) },
    ])
      await createProduct({ ...newItem('A'), ...change }).expect(400);
    for (const suffix of [
      '?lang=fr',
      '/a?lang=fr',
      '?category=x',
      '?concern=x',
      '?featured=1',
      '?bestSeller=yes',
    ])
      await api()
        .get('/api/products/storefront' + suffix)
        .expect(400);
  });

  it('edits storefront text alongside a gallery upload without adjusting stock', async () => {
    await seedProducts({ ...newItem('A'), isVisible: true });
    const before = await movements();
    images.uploadImage.mockResolvedValueOnce({
      public_id: 'gallery',
      secure_url: 'https://example.test/gallery',
    });
    await api()
      .patch('/api/products/a')
      .field(
        'data',
        JSON.stringify({
          product: { nameEn: 'Edited' },
          images: { additions: [{ fileIndex: 0, type: 'main', sortOrder: 0 }] },
        }),
      )
      .attach('files', Buffer.from('sample'), 'a.jpg')
      .expect(200);
    expect((await api().get('/api/products/storefront/a')).body).toMatchObject({
      name: 'Edited',
      images: ['https://example.test/gallery'],
    });
    expect(await movements()).toEqual(before);
  });
});
