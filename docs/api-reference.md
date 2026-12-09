# Viora API Reference

Base URL: `http://localhost:4000/api`

All JSON endpoints use JSON; purchases and product updates use multipart form data where file uploads are required. Validation uses a global whitelist with `403` not used; invalid input returns `400`.

## Products

- `GET /products` - admin product list. Query: `search`, `name`, `brand`, `isAvailable=true|false`, `isVisible=true|false`, `page` (default 1), `limit` (default 20, max 100). Returns `{ data, meta }` with cost, stock and full image objects.
- `POST /products` - create product from JSON.
- `GET /products/search?name=` - admin search. Empty names return `[]`.
- `GET /products/storefront` - visible public products. Returns safe product fields and string image URLs.
- `GET /products/storefront/:slug` - one visible public product.
- `GET /products/:slug` - admin lookup by slug; includes cost and stock.
- `PATCH /products/:slug` - multipart update. Form field `data` contains `{ product, images }`; `files` contains up to 10 images.

Create fields: `name`, `costPrice`, `defaultSalePrice`; optional `brand`, `slug`, `description`, `stockQuantity`, `isVisible`, `isAvailable`, `shortDescription`, `benefits`, `ingredients`, `howToUse`, `size`, `sizeUnit`. Prices require non-negative numbers; quantity requires a non-negative integer.

## Orders

- `GET /orders` - list `{ data, meta }`. Filters: `page`, `limit`, `status=pending|delivered|cancelled`, `search`, `from`, `to`, `adId`, `isPaymentReceived`.
- `POST /orders` - create. Required `customerName`, `phone`, `orderId`, `address`, `items`. Item fields: `productId`, `quantity`, `unitSalePrice`. Optional `deliveryCost` (default 4), `deliveryCharged` (default 0), `adId`.
- `GET /orders/:id`
- `PATCH /orders/:id`
- `PATCH /orders/:id/deliver`
- `PATCH /orders/:id/cancel`

Creating or updating a pending order deducts/reconciles stock transactionally. Only pending orders can be delivered or cancelled. Delivered orders only allow `isPaymentReceived` updates.

## Purchases

- `GET /purchases` - query `page`, `limit`, `search`, `from`, `to`, `supplier`, `productId`.
- `POST /purchases` - multipart. Form `data` JSON and optional `invoice` image. Items require `productId` or `newProduct`.
- `GET /purchases/:id`
- `PATCH /purchases/:id` - JSON, existing product IDs only.
- `DELETE /purchases/:id`

Purchase totals are stored to two decimal places. Editing reverses the old purchase stock and applies the new quantities in one transaction. Deletion reverses stock and removes the purchase.

## Inventory

- `GET /inventory` - stock snapshot for every product, including `stockStatus=out_of_stock|low_stock|in_stock`.
- `GET /inventory/movements` - query `productId`, `page`, `limit`. Returns `{ data, meta }`.
- `POST /inventory/adjust` - JSON `{ productId, quantityChange, reason? }`. `quantityChange` must be a non-zero integer and negative adjustments cannot make stock negative.

## Ads

- `POST /ads/sync` - fetch Windsor data and upsert ads/daily spend.
- `GET /ads` - paginated campaign list with profit/spend metrics. Filters: `search`, `status`, `isActive`, `campaignName`, `adSetName`, `page`, `limit`.
- `GET /ads/:id`

## Advertising Performance

- `GET /advertising-performance`
- `GET /advertising-performance/:adId`

Range parameters: `range=today|yesterday|last-7-days|last-30-days|this-month|last-month|max|custom`, `from`, `to`, `page`, `limit`.

## Reports

- `GET /reports`
- `GET /reports/delivery-metrics`
- `GET /reports/top-products`
- `GET /reports/product-performance`
- `GET /reports/sales-by-day`
- `GET /reports/ad-performance/:adId`

All report routes accept the same range parameters. Date-only `to` filters include the complete selected day.

## Errors

Nest exceptions return status and a `message` field, for example:

```json
{ "statusCode": 400, "message": "Insufficient stock for product Serum", "error": "Bad Request" }
```
