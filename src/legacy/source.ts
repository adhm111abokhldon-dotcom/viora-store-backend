import { MongoClient, type Db, ObjectId } from 'mongodb';

export type LegacyOrder = {
  _id: ObjectId;
  orderNumber?: number;
  customer: string;
  phone: string;
  address?: string;
  createdAt: Date;
  updatedAt?: Date;
  deliveredAt?: Date | null;
  status: 'Pending' | 'Delivered' | 'Cancelled';
  deliveryCharged?: number;
  deliveryCost?: number;
  total: number;
  items: {
    productId: ObjectId;
    name: string;
    quantity: number;
    unitCost: number;
    unitPrice: number;
  }[];
};

export type SourceData = {
  orders: LegacyOrder[];
  products: { _id: ObjectId; productNumber: number; name: string }[];
};

async function verifyReader(db: Db, expectedUser: string) {
  const { authInfo } = await db.command({ connectionStatus: 1 });
  const users = authInfo?.authenticatedUsers;
  const roles = authInfo?.authenticatedUserRoles;
  if (
    !expectedUser ||
    users?.length !== 1 ||
    users[0].user !== expectedUser ||
    roles?.length !== 1 ||
    roles[0].role !== 'read' ||
    roles[0].db !== db.databaseName
  ) {
    throw new Error(
      'Expected the dedicated Mongo reader with only read on the configured database',
    );
  }
}

export async function readCollections(
  db: Db,
  expectedUser: string,
): Promise<SourceData> {
  await verifyReader(db, expectedUser);
  const products = await db
    .collection<SourceData['products'][number]>('products')
    .find({}, { projection: { _id: 1, productNumber: 1, name: 1 } })
    .toArray();
  const orders = await db
    .collection<LegacyOrder>('orders')
    .find(
      {},
      {
        projection: {
          _id: 1,
          orderNumber: 1,
          customer: 1,
          phone: 1,
          address: 1,
          createdAt: 1,
          updatedAt: 1,
          deliveredAt: 1,
          status: 1,
          deliveryCharged: 1,
          deliveryCost: 1,
          total: 1,
          'items.productId': 1,
          'items.name': 1,
          'items.quantity': 1,
          'items.unitCost': 1,
          'items.unitPrice': 1,
        },
      },
    )
    .sort({ _id: 1 })
    .toArray();
  return { products, orders };
}

export type CatalogProduct = SourceData['products'][number] & {
  cost: number;
  price: number;
};
export type CatalogOrder = Pick<LegacyOrder, '_id' | 'status'> & {
  items: { productId: ObjectId }[];
};

export async function readCatalog(db: Db, expectedUser: string) {
  await verifyReader(db, expectedUser);
  const orders = await db
    .collection<CatalogOrder>('orders')
    .find(
      { status: { $in: ['Delivered', 'Cancelled'] } },
      { projection: { _id: 1, status: 1, 'items.productId': 1 } },
    )
    .sort({ _id: 1 })
    .toArray();
  const ids = new Map<string, ObjectId>();
  for (const order of orders) {
    for (const item of Array.isArray(order.items) ? order.items : []) {
      if (item?.productId instanceof ObjectId)
        ids.set(String(item.productId), item.productId);
    }
  }
  const products = await db
    .collection<CatalogProduct>('products')
    .find(
      { _id: { $in: [...ids.values()] } },
      { projection: { _id: 1, productNumber: 1, name: 1, cost: 1, price: 1 } },
    )
    .toArray();
  return { orders, products };
}

export async function withReader<T>(
  uri: string,
  database: string,
  user: string,
  read: (db: Db, user: string) => Promise<T>,
) {
  const client = new MongoClient(uri, {
    retryWrites: false,
    serverSelectionTimeoutMS: 15000,
  });
  try {
    await client.connect();
    return await read(client.db(database), user);
  } finally {
    await client.close();
  }
}

export function readMongo(uri: string, database: string, user: string) {
  return withReader(uri, database, user, readCollections);
}
