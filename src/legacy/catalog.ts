import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { DataSource } from 'typeorm';
import { validMoney, validText, type Mapping } from './plan.js';
import type { CatalogOrder, CatalogProduct } from './source.js';

type Source = { orders: CatalogOrder[]; products: CatalogProduct[] };
type Local = { id: number; slug: string; productNumber: string | null };
type Link = { mongoProductId: string; productId: number };
type Entry = {
  mongoProductId: string;
  productNumber: string;
  slug: string;
  name: string;
  costPrice: string;
  defaultSalePrice: string;
};
type Problem = {
  mongoProductId: string | null;
  orderIds: string[];
  reason: string;
};

export function planCatalog(source: Source, local: Local[], links: Link[]) {
  const references = new Map<string, Set<string>>();
  const unresolved: Problem[] = [];
  const counts = { Delivered: 0, Cancelled: 0 };
  for (const order of source.orders) {
    if (order.status !== 'Delivered' && order.status !== 'Cancelled') continue;
    counts[order.status]++;
    const orderId = String(order._id);
    if (!Array.isArray(order.items) || !order.items.length) {
      unresolved.push({
        mongoProductId: null,
        orderIds: [orderId],
        reason: 'missing order items',
      });
      continue;
    }
    for (const item of order.items) {
      if (!(item?.productId instanceof ObjectId)) {
        unresolved.push({
          mongoProductId: null,
          orderIds: [orderId],
          reason: 'invalid or missing product ObjectId',
        });
        continue;
      }
      const key = String(item.productId);
      const ids = references.get(key) ?? new Set<string>();
      ids.add(orderId);
      references.set(key, ids);
    }
  }
  const byKey = new Map<string, CatalogProduct>();
  const numbers = new Set<number>(),
    duplicates = new Set<number>();
  for (const product of source.products) {
    const key = String(product._id);
    if (!references.has(key)) continue;
    byKey.set(key, product);
    if (numbers.has(product.productNumber))
      duplicates.add(product.productNumber);
    numbers.add(product.productNumber);
  }
  const productsById = new Map(local.map((p) => [p.id, p]));
  const slugs = new Set(local.map((p) => p.slug));
  const codes = new Set(local.map((p) => p.productNumber));
  const linked = new Map(links.map((l) => [l.mongoProductId, l.productId]));
  const existing: Link[] = [],
    wouldCreate: Entry[] = [];
  for (const mongoProductId of [...references.keys()].sort()) {
    const product = byKey.get(mongoProductId);
    const orderIds = [...references.get(mongoProductId)!];
    const flag = (reason: string) =>
      unresolved.push({ mongoProductId, orderIds, reason });
    if (!product) {
      flag('missing Mongo product');
      continue;
    }
    const { name, cost, price, productNumber: number } = product;
    const start = unresolved.length;
    if (!validText(name, 150)) flag('missing or invalid name');
    if (!validMoney(cost)) flag('missing or invalid cost');
    if (!validMoney(price)) flag('missing or invalid price');
    if (!Number.isSafeInteger(number) || number <= 0)
      flag('missing or invalid productNumber');
    else if (duplicates.has(number))
      flag('duplicate Mongo productNumber ' + number);
    if (start !== unresolved.length) continue;
    const productNumber = 'LEG-' + number;
    const slug = 'legacy-' + mongoProductId;
    const productId = linked.get(mongoProductId);
    if (productId !== undefined) {
      const target = productsById.get(productId);
      if (
        productId <= 2 ||
        !target ||
        target.productNumber !== productNumber ||
        target.slug !== slug
      )
        flag('conflicting or protected destination link');
      else existing.push({ mongoProductId, productId });
      continue;
    }
    if (codes.has(productNumber) || slugs.has(slug)) {
      flag('destination number or slug already in use');
      continue;
    }
    wouldCreate.push({
      mongoProductId,
      productNumber,
      slug,
      name,
      costPrice: cost.toFixed(2),
      defaultSalePrice: price.toFixed(2),
    });
  }
  return {
    counts,
    referencedProducts: references.size,
    wouldCreate,
    existing,
    unresolved,
  };
}

export async function prepareCatalog(
  destination: DataSource,
  source: Source,
  review?: string,
) {
  return destination.transaction(async (manager) => {
    if (review === undefined) await manager.query('SET TRANSACTION READ ONLY');
    else
      await manager.query(
        'LOCK TABLE public.products IN SHARE ROW EXCLUSIVE MODE',
      );
    const [check] = await manager.query<{ present: boolean }[]>(
      "SELECT to_regclass('public.legacy_product_links') IS NOT NULL AS present",
    );
    const links = check.present
      ? await manager.query<Link[]>(
          'SELECT "mongoProductId","productId" FROM public.legacy_product_links',
        )
      : [];
    // Read unique keys for collision detection only. Native rows are never candidates.
    const local = await manager.query<Local[]>(
      'SELECT id,slug,"productNumber" FROM public.products WHERE id NOT IN (1,2)',
    );
    const report = planCatalog(source, local, links);
    const reviewId = createHash('sha256')
      .update(JSON.stringify(report))
      .digest('hex');
    const products = [...report.existing];
    if (review !== undefined) {
      if (report.unresolved.length || reviewId !== review)
        throw new Error('Catalog review required. Run preview again.');
      if (!check.present && report.wouldCreate.length) {
        await manager.query(`CREATE TABLE public.legacy_product_links (
          "mongoProductId" varchar(24) PRIMARY KEY,
          "productId" integer UNIQUE NOT NULL REFERENCES public.products(id) CHECK ("productId" > 2)
        )`);
      }
      for (const entry of report.wouldCreate) {
        const [row] = await manager.query<{ id: number }[]>(
          `
          INSERT INTO public.products (name,"productNumber",slug,"costPrice","defaultSalePrice",
            "stockQuantity","isAvailable","isVisible")
          VALUES ($1,$2,$3,$4,$5,0,false,false) RETURNING id`,
          [
            entry.name,
            entry.productNumber,
            entry.slug,
            entry.costPrice,
            entry.defaultSalePrice,
          ],
        );
        await manager.query(
          'INSERT INTO public.legacy_product_links ("mongoProductId","productId") VALUES ($1,$2)',
          [entry.mongoProductId, row.id],
        );
        products.push({
          mongoProductId: entry.mongoProductId,
          productId: row.id,
        });
      }
    }
    const mapping: Mapping = {
      products: products.sort((a, b) =>
        a.mongoProductId.localeCompare(b.mongoProductId),
      ),
      reservePending: [],
    };
    return {
      ...report,
      reviewId: report.unresolved.length ? null : reviewId,
      created: review === undefined ? 0 : report.wouldCreate.length,
      mapping,
    };
  });
}
