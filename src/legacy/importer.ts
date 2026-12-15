import type { DataSource } from 'typeorm';
import { InventoryService } from '../inventory/inventory.service.js';
import { InventoryMovementType } from '../inventory/entities/inventory-movement.entity.js';
import {
  planImport,
  type Mapping,
  type CatalogRow,
  type Existing,
} from './plan.js';
import type { SourceData } from './source.js';

export async function importOrders(
  destination: DataSource,
  source: SourceData,
  mapping: Mapping,
  apply = false,
  preview?: (report: ReturnType<typeof planImport>['report']) => void,
) {
  return destination.transaction(async (manager) => {
    if (!apply) await manager.query('SET TRANSACTION READ ONLY');
    const catalog = await manager.query<CatalogRow[]>(
      'SELECT id,name,"stockQuantity","isAvailable" FROM products',
    );
    // Include archived keys. A rerun must never revive a manually archived order.
    const existing = await manager.query<Existing[]>(
      'SELECT "legacyMongoId","legacyOrderNumber","orderNumber","orderId" FROM orders',
    );
    const { ready, report } = planImport(source, mapping, catalog, existing);
    preview?.(report);
    if (!apply) return { report, imported: 0 };
    const inventory = new InventoryService(destination);
    const pendingIds = report.pendingToReserve.flatMap((o) =>
      o.items.map((i) => i.productId),
    );
    const locked = await inventory.lockProducts(manager, pendingIds);
    let imported = 0;
    for (const order of ready) {
      const [row] = await manager.query<{ id: number }[]>(
        `
        INSERT INTO orders ("legacyMongoId","legacyOrderNumber","orderNumber","orderId",
          "customerName",phone,address,status,"totalAmount","deliveryCharged","deliveryCost",
          "createdAt","deliveredAt","updatedAt","isPaymentReceived","adId")
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
          $12::timestamptz AT TIME ZONE 'UTC', $13::timestamptz AT TIME ZONE 'UTC',
          $14::timestamptz AT TIME ZONE 'UTC',NULL,NULL)
        ON CONFLICT ("legacyMongoId") DO NOTHING RETURNING id`,
        [
          order.id,
          order.number,
          order.reference,
          order.orderId,
          order.customer,
          order.phone,
          order.address,
          order.status,
          order.total,
          order.charged,
          order.cost,
          order.createdAt,
          order.deliveredAt,
          order.updatedAt,
        ],
      );
      if (!row) continue;
      for (const item of order.lines) {
        await manager.query(
          `INSERT INTO order_items
          ("orderId","productId","productName",quantity,"unitSalePrice","unitCost")
          VALUES ($1,$2,$3,$4,$5,$6)`,
          [
            row.id,
            item.productId,
            item.name,
            item.quantity,
            item.price,
            item.cost,
          ],
        );
        if (order.status === 'pending') {
          const product = locked.get(item.productId);
          if (!product?.isAvailable)
            throw new Error('Pending reservation changed. Preview again');
          await inventory.changeStock(
            manager,
            {
              productId: item.productId,
              quantityChange: -item.quantity,
              type: InventoryMovementType.ORDER,
              referenceId: row.id,
              reason: 'Reviewed legacy pending reservation',
            },
            product,
          );
        }
      }
      imported++;
    }
    return { report, imported };
  });
}
