# Viora API Reference

Base URL: `http://localhost:4000/api`

Invalid input and unexpected DTO fields return 400. Use JSON unless multipart fields are specified. See [business rules](business-logic.md) for monetary definitions and [frontend changes](frontend-handoff.md) for compatibility.

## Products

All paths below include the API prefix. Product reads cover active products only.

- `GET /api/products` returns `{data,meta}` with admin fields. Filters are `search` (alias `name`), `brand`, `isAvailable`, `isVisible`, `stockStatus`, `page` (1) and `limit` (20, maximum 100). Search matches name, product number, brand or description. Use `in_stock` for more than 10 units, `low_stock` for 1–10 or `out_of_stock` for zero.
- `GET /api/inventory/summary` returns e.g. `{"products":6,"units":20,"lowStock":2,"outOfStock":3,"stockValue":"125.50"}`. The decimal string `stockValue` sums current unit cost times available quantity across all non-archived products, including hidden products. Search, stock filters and pagination do not affect this summary. Empty inventory returns `"0.00"`.
- `GET /api/products/search?name=serum` returns an array of admin products. An empty query returns an empty array. `GET /api/products/:slug` returns one admin product.
- `GET /api/products/storefront` and `GET /api/products/storefront/:slug` only show visible products. Images are URL strings. Internal stock, cost and visibility are omitted.

### Create and update

`POST /api/products` returns 201. `PATCH /api/products/:slug` returns 200. Both use multipart/form-data with one `data` field containing a JSON string and optional repeated `files` entries. Example creation with one image

```json
{"product":{"name":"Rose Serum","costPrice":4.75,"defaultSalePrice":12.5,"stockQuantity":8,"isVisible":false},"images":{"additions":[{"fileIndex":0,"type":"main","sortOrder":0}]}}
```

- Creation requires nonblank `name` (up to 150 characters), `costPrice` and `defaultSalePrice` (JSON numbers from 0 through 99999999.99 with up to two decimal places), and `stockQuantity` (integer from 0 through 2147483647). The server assigns `PRD-<id>` and a unique slug, reserving archived slugs too. Do not send productNumber, slug, archivedAt or isAvailable on create.
- Optional fields include `isVisible` (boolean, initially false) and nullable `brand` (100 characters), `shortDescription`, `description`, `benefits`, `ingredients`, `howToUse`, `size` (nonnegative number with up to two decimals) and `sizeUnit` (10 characters). Visibility is independent of availability. Positive active stock enables ordering.
- On PATCH, send a `product` object and omit unchanged fields. For example `{"product":{"costPrice":5.25,"stockQuantity":6}}` sets the absolute available quantity. Only changes in stock create signed `manual_adjustment` movements, including positive opening stock. Retained order lines keep their recorded costs. A PATCH may set a unique lowercase alphanumeric slug with single hyphen separators, up to 180 characters. The slugs `search`, `storefront` and `add-product` are reserved.
- Images are optional. Each new file needs one `images.additions` entry with its unique zero-based `fileIndex`, `type` (main, detail or feedback) and optional nonnegative integer `sortOrder` (default 0). Maximum 10 JPEG, PNG or WebP uploads per request, 5 MiB each. To edit existing images, use `images.updates` with image ID and optional type and sortOrder, or `images.deleteIds` for removal. Example gallery patch with no uploads is `{"product":{},"images":{"updates":[{"id":31,"sortOrder":0,"type":"main"}],"deleteIds":[32]}}`.

Both writes return the admin product directly. Example selected response fields

```json
{"id":17,"productNumber":"PRD-17","slug":"rose-serum","name":"Rose Serum","costPrice":"4.75","defaultSalePrice":"12.50","stockQuantity":8,"isAvailable":true,"isVisible":false,"images":[{"id":31,"productId":17,"url":"https://example.org/rose.webp","publicId":"rose","type":"main","sortOrder":0}]}
```

### Archive

`DELETE /api/products/:slug` takes no body. Success and retries return 200 with `{"id":17,"archived":true}`. A pending order blocks archival with 409. The server checks for pending lines under the same product lock used for reservations. Archived products retain identity, stock, images, movements and historical order links. A delivered cancellation can return stock once without making an archived product active or available.

Invalid fields return 400, missing or inactive resources return 404 and unique-key races can return 409. Nest error `message` can be text or an array. Refresh catalog, product details and inventory after successful writes. The Purchases API is retired. Historical invoice data and purchase movements are preserved.

## Orders

- `GET /orders` - list `{ data, dateBasis, meta, collections }` ([OpenAPI](orders.openapi.yaml)). Filters: `page`, `limit`, `status=pending|delivered|cancelled`, `search`, `from`, `to`, `adId`, `isPaymentReceived`.
- `POST /orders` - create. Required `customerName`, `phone`, `orderId`, `address`, `items`. Item fields: `productId`, `quantity`, `unitSalePrice`. Optional `deliveryCost` (default 4), `deliveryCharged` (default 0), `adId`.
- `GET /orders/:id`
- `PATCH /orders/:id`
- `PATCH /orders/:id/deliver`
- `PATCH /orders/:id/cancel` cancels pending or delivered orders, including imports. See [cancellation contract](frontend-handoff.md#cancel-an-order).
- `DELETE /orders/:id` archives a cancelled order and returns `{ "id": 42, "deleted": true }`.
- `PATCH /orders/:id/restore` restores it as cancelled and returns `{ "id": 42, "deleted": false }`.

Order reads return items in ascending ID order with `productImageUrl: string | null`. See [order actions and collection examples](frontend-handoff.md#orders).

Use numeric `id` in paths. The unique `orderNumber` is generated as `ORD-<id>`. The separate `orderId` is a required external reference (1-10 characters on creation, up to 24 on edit). New orders start pending and reserve stock. Item edits replace the collection and reconcile only differences. A status-only patch accepts `delivered` or `cancelled`. Combining status with edits returns 400. Dedicated actions accept an empty body. A repeated cancellation succeeds without releasing more stock. Delivered details accept customerName, phone, address, orderId and adId (null unlinks the ad). Send isPaymentReceived alone for collection or undo. Use the dedicated cancellation route. Imported orders follow the same rules and retain their original import keys and dates. Required fields reject null.

## Inventory

- `GET /inventory` - stock snapshot for every active product, including `stockStatus=out_of_stock|low_stock|in_stock`.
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

Supported presets are `today`, `yesterday`, `last-7-days` (default), `last-30-days`, `this-month` (alias `month-to-date`), `last-month`, `max` and `custom` with both `from` and `to`. Use `page` and `limit` for linked orders. The list accepts `adsPage`, `adsLimit` and the ad filters above. Its summary covers all matching ads. Sales and profit use delivered orders filtered by creation date, including those without a delivery timestamp. Linked orders and acquisition counts use creation date and exclude cancelled orders.

## Reports

- `GET /reports`
- `GET /reports/collections` returns `unreceivedOrders` and `grossUnreceivedAmount`, defaulting to all dates.
- `GET /reports/delivery-metrics`
- `GET /reports/top-products`
- `GET /reports/product-performance`
- `GET /reports/sales-by-day` returns Dubai creation dates as YYYY-MM-DD.
- `GET /reports/sales-by-month` uses the same financial fields with YYYY-MM keys in `date`. Both series include `deliveredOrders` and respect partial periods.
- `GET /reports/ad-performance/:adId`

Reports accept the same range parameters. Calendar dates include both selected days in Asia/Dubai, ending before the next local day. Sales and profits use `dateBasis: "createdAt"`. Courier receivables use `collectionsDateBasis: "deliveredAt"`. The summary includes `productRevenue`, `productCost`, `deliveryCost`, `deliveryCharged`, `customerTotal`, `productProfit`, `profitBeforeAdvertising`, advertising allocations and `netProfitAfterAdvertising`.

## Errors

Nest exceptions return status and a `message` field, for example:

```json
{ "statusCode": 400, "message": "Insufficient stock for product Serum", "error": "Bad Request" }
```
