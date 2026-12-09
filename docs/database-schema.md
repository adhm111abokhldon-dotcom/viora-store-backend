# Database Schema

Production migrations are mandatory; `synchronize` is disabled.

## Products

`products`: `id`, `name`, `productNumber` unique, `brand`, `slug` unique, `costPrice numeric(10,2)`, `defaultSalePrice numeric(10,2)`, `stockQuantity integer`, storefront text fields, `isVisible boolean`, `isAvailable boolean`, timestamps.

## Product Images

`product_images`: `id`, `productId`, `url`, `publicId`, `type enum(main|detail|feedback)`, `sortOrder`, timestamps. Product deletion is not currently exposed.

## Orders

`orders`: `id`, unique `orderNumber`, `orderId`, customer fields, `status enum(pending|delivered|cancelled)`, `totalAmount numeric(10,2)`, `deliveryCost numeric(10,2)`, `deliveryCharged numeric(10,2)`, `isPaymentReceived`, timestamps and `deliveredAt`. `adId` is nullable and uses `ON DELETE SET NULL`.

`order_items`: snapshots `productId`, `productName`, `quantity`, `unitCost numeric(10,2)`, `unitSalePrice numeric(10,2)`.

## Purchases

`purchases`: supplier, date, notes, `productsCost`, `deliveryCost`, `totalCost numeric(10,2)`, invoice URLs/public ID, reference number, unique purchase number, timestamps.

`purchase_items`: purchase/product relations, quantity and historical `unitCost numeric(10,2)`.

## Inventory

`inventory_movements`: `id`, `productId`, signed `quantityChange`, movement `type enum(purchase|order|order_update|order_cancel|manual_adjustment)`, nullable `referenceId`, nullable `reason`, timestamp. Product relation uses `RESTRICT`.

## Ads

`ads`: internal `id`, unique `externalAdId`, name/campaign/ad-set metadata, `totalSpend numeric(12,2)`, status, active flag, sync timestamp.

`windsor_ad_daily_spend`: ad/date unique pair and daily `amount numeric(12,2)`.

## Migration Behavior

`1796800000000-InitialSchema` creates the initial schema. `1796800000001-InventoryReasonAndAdjustment` adds `reason` and the `manual_adjustment` enum value. Existing databases run migrations in order. Rollback of the new migration removes `reason`; PostgreSQL leaves the enum value available.
