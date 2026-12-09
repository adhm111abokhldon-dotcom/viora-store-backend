# Business Logic

## Product Cost

When an existing product is purchased, `costPrice` is updated to the latest purchase item unit cost. It is not an average or FIFO value. Existing order items retain their historical `unitCost`; editing/deleting purchases does not rewrite old order snapshots. This policy is explicit but may not represent weighted cost of inventory batches. Historical profitability should be interpreted with that limitation.

## Orders

An order is created as `pending`, snapshots item names, sale prices and current product costs, and deducts stock in the same database transaction. Pending status is the only state eligible for delivery or cancellation. Cancellation restores stock exactly once and is idempotent. Delivered orders cannot be cancelled or have financial/items edited through the update endpoint.

Stock changes use pessimistic product-row locks. Order item edits reconcile the difference in stock and retain snapshots for unchanged items.

## Purchases

Purchase creation updates product cost, creates purchase items and increases stock transactionally. Editing reverses old purchase additions and applies the replacement quantities transactionally. Deletion reverses stock. Negative stock is rejected. Invoice upload is completed outside the database transaction and cleaned up if the database transaction fails.

## Inventory

Every stock-changing operation records an inventory movement with a signed quantity, movement type and optional source/reference. Manual adjustments use `manual_adjustment` and optional reason text. Low stock is currently defined as 1–10 units, out-of-stock is zero or less.

## Advertising

Windsor sync is idempotent by external ad ID and ad/date daily spend key. Spend uses USD or AED converted using `WINDSOR_AED_TO_USD_RATE` (default 3.67). Windsor metrics are tracked separately from order revenue. Ad profit excludes cancelled and pending orders and is calculated from delivered orders only.

## Financial Rules

Product revenue is sale price × quantity. Product cost is snapshotted unit cost × quantity. Actual delivery cost and customer delivery charge are separate fields. Delivered order profit is product revenue minus product cost minus actual delivery cost. Advertising spend is Windsor daily spend for the selected period. Cancelled and pending orders are excluded from completed sales.
