import { DataSource } from 'typeorm';
import { Product } from '../products/entities/product.entity.js';
import { ProductImage } from '../products/entities/product-image.entity.js';
import { InventoryMovement } from '../inventory/entities/inventory-movement.entity.js';
export function required(name: string) {
  const value = process.env[name];
  if (!value?.trim()) throw new Error('Missing ' + name);
  return value;
}

export function destinationConfig(apply: boolean) {
  const url = required('LEGACY_DESTINATION_URL');
  const target = new URL(url);
  if (
    !['postgres:', 'postgresql:'].includes(target.protocol) ||
    !target.hostname ||
    !target.username ||
    !target.password ||
    target.pathname.length < 2 ||
    target.search ||
    target.hash
  ) {
    throw new Error(
      'Expected explicit postgres://user:password@host:port/database without query parameters',
    );
  }
  // Never bootstrap AppModule or its automatic schema configuration here.
  const destination = new DataSource({
    type: 'postgres',
    url,
    entities: [Product, ProductImage, InventoryMovement],
    synchronize: false,
    migrationsRun: false,
    installExtensions: false,
    logging: false,
    ssl:
      process.env.LEGACY_DESTINATION_TLS === 'true'
        ? { rejectUnauthorized: true }
        : false,
    extra: {
      options:
        '-c timezone=UTC' +
        (apply ? '' : ' -c default_transaction_read_only=on'),
    },
  });
  return { destination, target };
}
