import { ObjectId } from 'mongodb';
import type { DataSource } from 'typeorm';
import { planCatalog, prepareCatalog } from './catalog.js';
import { validateMapping } from './plan.js';
import type { CatalogOrder } from './source.js';

const product = (productNumber: number) => ({
  _id: new ObjectId(),
  name: 'arencia',
  price: 12.5,
  cost: 7,
  productNumber,
});
const order = (
  status: CatalogOrder['status'],
  ...products: { _id: ObjectId }[]
): CatalogOrder => ({
  _id: new ObjectId(),
  status,
  items: products.map((p) => ({ productId: p._id })),
});
const a = product(11),
  b = product(12),
  pending = product(13);
const source = {
  products: [a, b, pending],
  orders: [
    order('Delivered', a, a),
    order('Cancelled', a, b),
    order('Pending', pending),
  ],
};
const local = [1, 2].map((id) => ({
  id,
  slug: 'arencia-' + id,
  productNumber: 'PRD-' + id,
}));

describe('historical catalog', () => {
  it('keeps namesakes separate and skips pending-only products and native rows', () => {
    const plan = planCatalog(source, local, []);
    expect(plan.referencedProducts).toBe(2);
    expect(plan.wouldCreate.map((p) => p.mongoProductId)).toEqual(
      [String(a._id), String(b._id)].sort(),
    );
    expect(plan.wouldCreate[0]).toMatchObject({
      name: 'arencia',
      costPrice: '7.00',
      defaultSalePrice: '12.50',
    });
    expect(plan.existing).toEqual([]);
  });
  it('flags missing references, bad data and collisions without guessing', () => {
    const missing = product(49),
      dup = product(11),
      bad = product(14);
    bad.cost = NaN;
    bad.name = '';
    const plan = planCatalog(
      {
        products: [a, b, dup, bad],
        orders: [order('Cancelled', missing, a, b, dup, bad)],
      },
      [...local, { id: 3, slug: 'other', productNumber: 'LEG-12' }],
      [],
    );
    expect(plan.wouldCreate).toEqual([]);
    expect(plan.unresolved).toHaveLength(6);
    expect(plan.unresolved).toContainEqual(
      expect.objectContaining({
        mongoProductId: String(missing._id),
        reason: 'missing Mongo product',
      }),
    );
  });
  it('only reuses stored links and rejects protected IDs', () => {
    const [first, second] = planCatalog(source, local, []).wouldCreate;
    const existing = { mongoProductId: first.mongoProductId, productId: 3 };
    const plan = planCatalog(
      source,
      [...local, { id: 3, ...first }],
      [existing, { mongoProductId: second.mongoProductId, productId: 1 }],
    );
    expect(plan.existing).toEqual([existing]);
    expect(plan.wouldCreate).toEqual([]);
    expect(plan.unresolved).toHaveLength(1);
  });
  it('previews with read-only SQL and builds the importer mapping from generated IDs only', async () => {
    let id = 2;
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('to_regclass')) return [{ present: false }];
      if (sql.includes('FROM public.products')) return local;
      if (sql.includes('RETURNING id')) return [{ id: ++id }];
      return [];
    });
    const db = {
      transaction: (fn: (manager: { query: typeof query }) => unknown) =>
        fn({ query }),
    } as unknown as DataSource;
    const preview = await prepareCatalog(db, source);
    expect(query.mock.calls[0][0]).toBe('SET TRANSACTION READ ONLY');
    expect(
      query.mock.calls.every(([sql]) =>
        /^(SELECT|SET TRANSACTION READ ONLY)/.test(sql),
      ),
    ).toBe(true);
    expect(preview.mapping).toEqual({ products: [], reservePending: [] });
    expect(preview.created).toBe(0);
    await expect(prepareCatalog(db, source, 'stale')).rejects.toThrow('review');
    const result = await prepareCatalog(db, source, preview.reviewId!);
    validateMapping(result.mapping);
    expect(result.mapping.products.map((p) => p.productId)).toEqual([3, 4]);
    expect(result.mapping.reservePending).toEqual([]);
    const sql = query.mock.calls.map(([text]) => text).join(' ');
    expect(sql).toContain('0,false,false');
    expect(sql).not.toMatch(/purchases|inventory_movements|UPDATE |DELETE /i);
  });
});
