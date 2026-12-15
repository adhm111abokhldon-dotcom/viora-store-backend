# Viora API Reference

Base URL: `http://localhost:4000/api`

Invalid input and unexpected DTO fields return 400. Use JSON unless multipart fields are specified. See [business rules](business-logic.md) for monetary definitions and [frontend changes](frontend-handoff.md) for compatibility.

## Products

- `GET /products` - admin product list. Query: `search`, `name`, `brand`, `isAvailable=true|false`, `isVisible=true|false`, `page` (default 1), `limit` (default 20, max 100). Returns `{ data, meta }` with cost, stock and full image objects.
- `GET /products/search?name=` - admin search. Empty names return `[]`.
- `GET /products/storefront` - visible public products. Returns safe product fields and string image URLs.
- `GET /products/storefront/:slug` - one visible public product.
- `GET /products/:slug` - admin lookup by slug; includes cost and stock.
- `PATCH /products/:slug` - multipart update. Form field `data` contains `{ product, images }`; `files` contains up to 10 images.

Manual `POST /products` is removed. Create stock through `POST /purchases`. The product patch supports catalog data, storefront visibility and images. An optional `product.slug` uses lowercase letters, digits and single separating hyphens, up to 180 characters. Duplicate or reserved values (`storefront`, `search`) return 400. Stock and cost cannot be set on this path.

## Orders

- `GET /orders` - list `{ data, meta }`. Filters: `page`, `limit`, `status=pending|delivered|cancelled`, `search`, `from`, `to`, `adId`, `isPaymentReceived`.
- `PATCH /orders/:id/legacy-details` accepts only address, isPaymentReceived and adId for imported orders. Requires server-side `x-legacy-admin-token`. See [examples and exceptions for imported orders](frontend-handoff.md#imported-orders) and the [import runbook](legacy-order-import.md).
- `POST /orders` - create. Required `customerName`, `phone`, `orderId`, `address`, `items`. Item fields: `productId`, `quantity`, `unitSalePrice`. Optional `deliveryCost` (default 4), `deliveryCharged` (default 0), `adId`.
- `GET /orders/:id`
- `PATCH /orders/:id`
- `PATCH /orders/:id/deliver`
- `PATCH /orders/:id/cancel`
- `DELETE /orders/:id` archives a cancelled order and returns `{ "id": 42, "deleted": true }`.
- `PATCH /orders/:id/restore` restores it as cancelled and returns `{ "id": 42, "deleted": false }`.

Order reads return items in ascending ID order with `productImageUrl: string | null`. See [order actions and collection examples](frontend-handoff.md#orders).

Use numeric `id` in paths. The unique `orderNumber` is generated as `ORD-<id>`. The separate `orderId` is a required external reference (1–10 characters). New orders start pending and reserve stock. Item edits replace the collection and reconcile only differences. A status-only patch accepts `delivered` or `cancelled`. Combining status with edits returns 400. Dedicated actions accept an empty body. A repeated cancellation succeeds without releasing more stock. Delivered orders only allow `isPaymentReceived`. Required fields reject null.

## Purchases

- `GET /purchases` - query `page`, `limit`, `search`, `from`, `to`, `supplier`, `productId`.
- `POST /purchases` - multipart. Form `data` JSON and optional `invoice` image. Items require `productId` or `newProduct`.
- `GET /purchases/:id`
- `PATCH /purchases/:id` - JSON, existing product IDs only.
- `DELETE /purchases/:id`

The multipart `data` field contains serialized JSON. The optional `invoice` is JPEG, PNG or WebP up to 5 MiB. The example creates one product.

```json
{
  "supplierName": "Supplier",
  "purchaseDate": "2026-01-01",
  "deliveryCost": 4.25,
  "items": [
    { "newProduct": { "name": "Serum", "defaultSalePrice": 20 }, "quantity": 10, "unitCost": 5 }
  ]
}
```

For a full JSON edit, send the same fields with items such as `{ "productId": 1, "quantity": 9, "unitCost": 5 }`. Preserve optional notes and delivery cost in the payload. The invoice image stays unchanged. Negative stock rejects the entire edit or deletion. Product searches and filters return all lines for matching invoices.

## Inventory

- `GET /inventory` - stock snapshot for every product, including `stockStatus=out_of_stock|low_stock|in_stock`.
- `GET /inventory/movements` - query `productId`, `page`, `limit`. Returns `{ data, meta }`.
- `POST /inventory/adjust` - JSON `{ productId, quantityChange, reason? }`. `quantityChange` must be a non-zero integer and negative adjustments cannot make stock negative.

## Ads

- `POST /ads/sync` - fetch Windsor data and upsert ads/daily spend.
- `GET /ads` - paginated campaign list with profit/spend metrics. Filters: `search`, `status`, `isActive`, `campaignName`, `adSetName`, `page`, `limit`.
- `GET /ads/sync-status` returns `lastSyncedAt`, `coverage` (`unknown`, `partial` or `complete`) and `todayMayBePartial`. The sync response also includes `skippedAsStale`. Missing rows are preserved.
- `GET /ads/:id`

## Advertising Performance

- `GET /advertising-performance`
- `GET /advertising-performance/:adId`

Supported presets are `today`, `yesterday`, `last-7-days` (default), `last-30-days`, `this-month` (alias `month-to-date`), `last-month`, `max` and `custom` with both `from` and `to`. Use `page` and `limit` for linked orders. The list accepts `adsPage`, `adsLimit` and the ad filters above. Its summary covers all matching ads. Sales and profit use delivered orders filtered by creation date, including those without a delivery timestamp. Linked orders and acquisition counts use creation date.

## Reports

- `GET /reports`
- `GET /reports/collections` returns `unreceivedOrders` and `grossUnreceivedAmount`, defaulting to all dates.
- `GET /reports/delivery-metrics`
- `GET /reports/top-products`
- `GET /reports/product-performance`
- `GET /reports/sales-by-day` returns Beirut creation dates as YYYY-MM-DD.
- `GET /reports/sales-by-month` uses the same financial fields with YYYY-MM keys in `date`. Both series include `deliveredOrders` and respect partial periods.
- `GET /reports/ad-performance/:adId`

Reports accept the same range parameters. Calendar dates include both selected days in Asia/Beirut, ending before the next local day. Sales and profits use `dateBasis: "createdAt"`. Courier receivables use `collectionsDateBasis: "deliveredAt"`. The summary includes `productRevenue`, `productCost`, `deliveryCost`, `deliveryCharged`, `customerTotal`, `productProfit`, `profitBeforeAdvertising`, advertising allocations and `netProfitAfterAdvertising`.

## Errors

Nest exceptions return status and a `message` field, for example:

```json
{ "statusCode": 400, "message": "Insufficient stock for product Serum", "error": "Bad Request" }
```
