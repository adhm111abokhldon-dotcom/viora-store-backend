import type { Db } from 'mongodb';
import { readCatalog, readCollections } from './source.js';

describe('legacy Mongo reader', () => {
  const read = { db: 'legacy', role: 'read' };
  function fixture(roles: (typeof read)[], user = 'reader') {
    const find = vi.fn(() => ({
      sort() {
        return this;
      },
      toArray: async () => [],
    }));
    const collection = vi.fn(() => ({ find }));
    const command = vi.fn(async () => ({
      authInfo: {
        authenticatedUsers: [{ user, db: 'admin' }],
        authenticatedUserRoles: roles,
      },
    }));
    return {
      db: { databaseName: 'legacy', collection, command } as unknown as Db,
      command,
      collection,
      find,
    };
  }
  it('blocks an unexpected identity or any broader role before collection access', async () => {
    for (const f of [
      fixture([]),
      fixture([read], 'wrong'),
      fixture([{ ...read, db: 'other' }]),
      fixture([{ ...read, role: 'readWrite' }]),
      fixture([read, { ...read, role: 'dbAdmin' }]),
    ]) {
      await expect(readCollections(f.db, 'reader')).rejects.toThrow(
        'dedicated',
      );
      await expect(readCatalog(f.db, 'reader')).rejects.toThrow('dedicated');
      expect(f.collection).not.toHaveBeenCalled();
    }
  });
  it('reads only final order references and catalog fields', async () => {
    const f = fixture([read]);
    await readCatalog(f.db, 'reader');
    expect(f.collection.mock.calls).toEqual([['orders'], ['products']]);
    expect(f.find.mock.calls).toEqual([
      [
        { status: { $in: ['Delivered', 'Cancelled'] } },
        { projection: { _id: 1, status: 1, 'items.productId': 1 } },
      ],
      [
        { _id: { $in: [] } },
        {
          projection: { _id: 1, productNumber: 1, name: 1, cost: 1, price: 1 },
        },
      ],
    ]);
  });
  it('only queries projected fields from products and orders', async () => {
    const f = fixture([read]);
    await readCollections(f.db, 'reader');
    expect(f.command.mock.calls).toEqual([[{ connectionStatus: 1 }]]);
    expect(f.collection.mock.calls).toEqual([['products'], ['orders']]);
    expect(f.find).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(f.find.mock.calls)).not.toContain('campaign');
  });
});
