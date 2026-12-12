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
    expect(db.options.synchronize).toBe(false);
    expect(db.migrations.length).toBeGreaterThanOrEqual(3);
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

  const invoice = (items: object[]) => ({
    supplierName: 'Supplier',
    purchaseDate: '2026-01-01',
    items,
  });
  const newItem = (name: string, quantity = 10, unitCost = 5) => ({
    newProduct: { name, defaultSalePrice: 20 },
    quantity,
    unitCost,
  });
  async function buy(...items: object[]) {
    const result = await api()
      .post('/api/purchases')
      .field('data', JSON.stringify(invoice(items)))
      .expect(201);
    return result.body;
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

  it('removes a $20 line permanently and returns one unit', async () => {
    await buy(newItem('A'), newItem('B'));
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
    await buy(newItem('A', 2), newItem('B', 1));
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
    await buy(
      { productId: 1, quantity: 1, unitCost: 7 },
      { productId: 2, quantity: 1, unitCost: 9 },
    );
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

  it('serializes competing cancellation routes and reverses stock exactly once', async () => {
    await buy(newItem('A', 2));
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

  it('accepts only one of two competing deliveries or cancellations', async () => {
    await buy(newItem('A'));
    await order([line(1)]);
    const results = await Promise.all([
      api().patch('/api/orders/1/deliver'),
      api().patch('/api/orders/1/cancel'),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 400,
    ]);
    const { status } = (await api().get('/api/orders/1')).body;
    expect(await stock()).toEqual([status === 'delivered' ? 9 : 10]);
    expect(await movements()).toHaveLength(status === 'delivered' ? 2 : 3);
  });

  it('rejects mixed fields and null, sets deliveredAt once and only permits payment edits', async () => {
    await buy(newItem('A'));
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
    await api().patch('/api/orders/1').send({ orderId: 'edited' }).expect(400);
    await api().patch('/api/orders/1/cancel').expect(400);
    await api()
      .patch('/api/orders/1')
      .send({ isPaymentReceived: true })
      .expect(200);
    expect((await api().get('/api/orders/1')).body).toMatchObject({
      status: 'delivered',
      deliveredAt: body.deliveredAt,
      isPaymentReceived: true,
      orderId: 'EXT-1',
    });
    expect(await stock()).toEqual([9]);
    expect(await movements()).toHaveLength(2);
  });

  it('edits an invoice with consumed stock by net quantity, rolling back invalid edits/deletes', async () => {
    await buy(newItem('A'), newItem('B'));
    await order([line(2, 8)]);
    const edit = (a: number, b: number) =>
      api()
        .patch('/api/purchases/1')
        .send({
          ...invoice([
            { productId: 1, quantity: a, unitCost: 5 },
            { productId: 2, quantity: b, unitCost: 5 },
          ]),
          supplierName: 'Updated',
          notes: 'new',
          deliveryCost: 0.55,
        });
    await edit(10, 10).expect(200);
    expect(await stock()).toEqual([10, 2]);
    expect(await movements()).toHaveLength(3);
    await edit(11, 9).expect(200);
    await edit(12, 7).expect(400);
    await api().delete('/api/purchases/1').expect(400);
    const fresh = (await api().get('/api/purchases/1').expect(200)).body;
    expect(fresh).toMatchObject({
      supplierName: 'Updated',
      notes: 'new',
      productsCost: '100.00',
      totalCost: '100.55',
    });
    expect(
      fresh.items
        .map((item: { quantity: number }) => item.quantity)
        .sort((a: number, b: number) => a - b),
    ).toEqual([9, 11]);
    expect(await stock()).toEqual([11, 1]);
    expect((await movements()).slice(3)).toEqual([
      { productId: 1, referenceId: 1, type: 'purchase', quantityChange: 1 },
      { productId: 2, referenceId: 1, type: 'purchase', quantityChange: -1 },
    ]);
  });

  it('selects the latest purchase date then id and never rewrites snapshots', async () => {
    await buy(newItem('A'));
    await order([line(1)]);
    const data = (unitCost: number, purchaseDate: string) => ({
      ...invoice([{ productId: 1, quantity: 2, unitCost }]),
      purchaseDate,
    });
    const cost = async () =>
      (await api().get('/api/products/a').expect(200)).body.costPrice;
    await api()
      .post('/api/purchases')
      .field('data', JSON.stringify(data(2, '2025-12-31')))
      .expect(201);
    expect(await cost()).toBe('5.00');
    await buy({ productId: 1, quantity: 2, unitCost: 8 });
    await api()
      .patch('/api/purchases/2')
      .send(data(3, '2025-12-30'))
      .expect(200);
    expect(await cost()).toBe('8.00');
    await api().delete('/api/purchases/3').expect(200);
    expect(await cost()).toBe('5.00');
    await api()
      .patch('/api/purchases/2')
      .send(data(6, '2026-01-03'))
      .expect(200);
    expect(await cost()).toBe('6.00');
    expect((await api().get('/api/orders/1')).body.items[0].unitCost).toBe(
      '5.00',
    );
  });

  it('filters invoices without truncating lines or pagination totals', async () => {
    await buy(newItem('Serum'), newItem('Oil'));
    await buy(
      { productId: 1, quantity: 1, unitCost: 5 },
      { productId: 2, quantity: 1, unitCost: 5 },
    );
    await buy(newItem('Mask'));
    for (const filter of ['productId=1', 'search=Serum']) {
      const { body } = await api()
        .get('/api/purchases?limit=1&page=2&' + filter)
        .expect(200);
      expect(body.meta).toMatchObject({ total: 2, totalPages: 2 });
      expect(body.data).toHaveLength(1);
      expect(body.data[0].items).toHaveLength(2);
    }
  });

  it('separates admin and storefront, applies slug changes and forbids manual creation', async () => {
    await api()
      .post('/api/products')
      .send({ name: 'A', stockQuantity: 42 })
      .expect(404);
    await buy(newItem('A'));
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

  it('only deletes invoice media after a successful commit', async () => {
    images.uploadImage.mockResolvedValueOnce({
      public_id: 'img',
      secure_url: 'https://example.test/img',
    });
    await api()
      .post('/api/purchases')
      .field('data', JSON.stringify(invoice([newItem('A')])))
      .attach('invoice', Buffer.from('sample'), 'i.jpg')
      .expect(201);
    await order([line(1)]);
    await api().delete('/api/purchases/1').expect(400);
    expect(images.deleteImage).not.toHaveBeenCalled();
    await api().patch('/api/orders/1/cancel').expect(200);
    let rowsAtCleanup: unknown;
    images.deleteImage.mockImplementationOnce(async () => {
      rowsAtCleanup = await db.query('SELECT id FROM purchases');
    });
    await api().delete('/api/purchases/1').expect(200);
    expect(rowsAtCleanup).toEqual([]);
    expect(images.deleteImage).toHaveBeenCalledWith('img');
    expect(await stock()).toEqual([0]);
    expect((await api().get('/api/products/a')).body.costPrice).toBe('5.00');
  });

  it('reports the permanent deletion after delivery, excluding pending and cancelled orders', async () => {
    await buy(newItem('A'), newItem('B'));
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

  it('uses Beirut half-open days, delivered profit, creation cohorts and independent payment status', async () => {
    await buy(newItem('A', 10, 3.25));
    await order([line(1, 2, 10.15)], {
      deliveryCost: 4.01,
      deliveryCharged: 1.11,
    });
    await api().patch('/api/orders/1/deliver').expect(200);
    // Beirut's 23-hour spring transition, delivery at the very first instant.
    await db.query(
      `UPDATE orders SET "createdAt"='2026-03-28 21:59:59.999999', "deliveredAt"='2026-03-28 22:00:00' WHERE id=1`,
    );
    const day = '?from=2026-03-29&to=2026-03-29';
    const before = '?from=2026-03-28&to=2026-03-28';
    expect((await api().get('/api/orders' + before)).body.meta.total).toBe(1);
    expect((await api().get('/api/orders' + day)).body.meta.total).toBe(0);
    const yesterday = (
      await api()
        .get('/api/reports' + before)
        .expect(200)
    ).body;
    expect(yesterday).toMatchObject({
      delivered: 1,
      summary: { deliveredOrders: 0, productRevenue: '0.00' },
    });
    const report = (
      await api()
        .get('/api/reports' + day)
        .expect(200)
    ).body;
    expect(report).toMatchObject({
      delivered: 0,
      dateBasis: 'deliveredAt',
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
        grossUnreceivedAmount: '21.41',
        unreceivedOrders: 1,
      },
    });
    expect(
      (await api().get('/api/reports/sales-by-day' + day)).body[0],
    ).toMatchObject({
      date: '2026-03-29',
      sales: '21.41',
      productProfit: '9.79',
      profitBeforeAdvertising: '10.90',
      dateBasis: 'deliveredAt',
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
    expect((await api().get('/api/reports' + day)).body.financials).toEqual(
      report.financials,
    );
    expect(await stock()).toEqual([8]);
    expect(await movements()).toHaveLength(2);
    await db.query(
      `UPDATE orders SET "deliveredAt"='2026-03-29 21:00:00' WHERE id=1`,
    );
    expect(
      (await api().get('/api/reports' + day)).body.summary.deliveredOrders,
    ).toBe(0);
  });

  it('reconciles full-filter ad totals with product reports, separates cohorts and uses equal per-unit delivery', async () => {
    await db.query(
      `INSERT INTO ads ("externalAdId","adName") VALUES ('first','Serum 1'),('second','Serum 2'),('other','Mask')`,
    );
    await db.query(`INSERT INTO windsor_ad_daily_spend ("adId",date,amount) VALUES
      (1,'2026-01-01',5),(1,'2026-01-02',5.01),(2,'2026-01-02',4),(3,'2025-12-01',12)`);
    await buy(newItem('A', 10, 5), newItem('B', 10, 3));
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
      `UPDATE orders SET "createdAt"='2026-01-01 10:00', "deliveredAt"=CASE WHEN status='delivered' THEN timestamp '2026-01-02 13:00' END`,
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
    expect(daily.dailyData[0]).toMatchObject({
      deliveredOrders: 0,
      advertisingSpend: '5.00',
    });
    expect(daily.dailyData[1]).toMatchObject({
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
      deliveredOrders: 2,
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
    await buy(newItem('A', 1));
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

  it('reconciles opposite input orders across concurrent purchases and filtered invoice edits', async () => {
    await buy(newItem('A'), newItem('B'));
    const item = (productId: number, quantity: number) => ({
      productId,
      quantity,
      unitCost: 7,
    });
    await Promise.all([
      buy(item(1, 1), item(2, 2)),
      buy(item(2, 3), item(1, 4)),
    ]);
    expect(await stock()).toEqual([15, 15]);
    await api()
      .patch('/api/purchases/1')
      .send(invoice([item(2, 10)]))
      .expect(200);
    expect(await stock()).toEqual([5, 15]);
    expect((await api().get('/api/products/a')).body.costPrice).toBe('7.00');
    expect((await movements()).at(-1)).toMatchObject({
      type: 'purchase',
      quantityChange: -10,
      productId: 1,
      referenceId: 1,
    });
  });

  it('distinguishes a confirmed arithmetic mismatch from ambiguous line evidence without repairing it', async () => {
    await buy(newItem('A'), newItem('B'));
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
});
