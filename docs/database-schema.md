# Database Schema

Production and test use migrations with schema synchronization disabled. Development runs no automatic schema changes. The application uses UTC for timestamp storage. Verify the historical time convention before interpreting older timestamp columns. No historical timestamps are converted.

## Products

`products`: `id`, `name`, `productNumber` unique, `brand`, `slug` unique, `costPrice numeric(10,2)`, `defaultSalePrice numeric(10,2)`, `stockQuantity integer`, storefront text fields, `isVisible boolean`, `isAvailable boolean`, timestamps.

## Product Images

`product_images`: `id`, `productId`, `url`, `publicId`, `type enum(main|detail|feedback)`, `sortOrder`, timestamps. Product deletion is not currently exposed.

## Orders

`orders` stores `id`, unique `orderNumber`, `orderId`, customer fields, `status enum(pending|delivered|cancelled)`, `totalAmount numeric(10,2)`, `deliveryCost numeric(10,2)`, `deliveryCharged numeric(10,2)`, `isPaymentReceived`, timestamps and `deliveredAt`. `adId` is nullable and uses `ON DELETE SET NULL`. Imported rows have a unique `legacyMongoId` and optionally a unique `legacyOrderNumber`. Both are nullable strings. `orderId` stores up to 24 characters for unnumbered imports. Address and payment allow null for unknown historical values.

`order_items`: snapshots `productId`, `productName`, `quantity`, `unitCost numeric(10,2)`, `unitSalePrice numeric(10,2)`.

The nullable timestamptz column `products.archivedAt` marks archived records. See [migration instructions](product-archive-migration.md).

## Retained purchase history

`purchases`: supplier, date, notes, `productsCost`, `deliveryCost`, `totalCost numeric(10,2)`, invoice URLs/public ID, reference number, unique purchase number, timestamps.

`purchase_items`: purchase/product relations, quantity and historical `unitCost numeric(10,2)`.

## Inventory

`inventory_movements`: `id`, `productId`, signed `quantityChange`, movement `type enum(purchase|order|order_update|order_cancel|manual_adjustment)`, nullable `referenceId`, nullable `reason`, timestamp. Product relation uses `RESTRICT`.

## Ads

`ads`: internal `id`, unique `externalAdId`, name/campaign/ad-set metadata, `totalSpend numeric(12,2)`, status, active flag, sync timestamp.

`windsor_ad_daily_spend`: ad/date unique pair and daily `amount numeric(12,2)`.

## Migration Behavior

`1796800000000-InitialSchema` creates the initial schema. `1796800000001-InventoryReasonAndAdjustment` adds `reason` and the `manual_adjustment` enum value. Existing databases run migrations in order. Rolling back the second migration removes `reason` and leaves the enum value available.

`1796800000002-WindsorSyncAndLineIndexes` creates `windsor_sync_state` with one row for the configured source. `issued` and `applied` track request order, `lastSyncedAt` and `coverage` describe the last accepted response. The migration indexes order lines by order ID, purchase lines by purchase ID and by product/purchase, and orders by creation time and ID. Rolling it back removes those indexes and the sync marker. Historical spend remains intact.

[Audit mismatched order totals](audit-order-totals.sql) runs a single SELECT. A confirmed total mismatch does not establish its cause. Candidate IDs and matching positive movements are review clues only. Verify the original invoice and movement history before any manual correction.
