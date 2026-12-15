# Frontend handoff

All paths use the `/api` prefix. See the [API reference](api-reference.md) and [financial definitions](business-logic.md).

## Catalog and invoices

- Replace manual product creation with a purchase containing `newProduct`. Remove calls to `POST /products`. The product starts hidden and its initial stock comes from the invoice.
- Admin catalog, search and detail use `GET /products`, `GET /products/search` and `GET /products/:slug`. They include cost, stock and full image objects for hidden and visible products.
- Public pages must use `GET /products/storefront` and `GET /products/storefront/:slug`. These responses contain image URL strings. The adjacent store's `libapi.ts` still requests admin paths and maps image objects. Update those calls before using that client publicly. Filtering admin data in the browser exposes it to the client. Route separation does not implement access control.
- `PATCH /products/:slug` accepts multipart `data` and optional `files`. When changing `product.slug`, use the returned slug for subsequent requests.
- `POST /purchases` accepts multipart `data` with optional `invoice`. `PATCH /purchases/:id` accepts the complete JSON invoice with existing product IDs. The current image is preserved. There is no image replacement field in the edit contract.
- A product filter on the purchase list returns the full invoice. Use `meta.total` for the count of matching invoices.

## Orders

Checked against dashboard `dev` at `5e9c10d`. The following examples show selected response fields.

| Current state | Request | Result |
| --- | --- | --- |
| Pending | `PATCH /orders/42` with `{"customerName":"Rana"}` | Updated pending order |
| Pending | `PATCH /orders/42/deliver` | Delivered order with `deliveredAt`. Stock was already reserved |
| Pending | `PATCH /orders/42/cancel` | Cancelled order. Repeated cancellation releases no additional stock |
| Delivered | `PATCH /orders/42` with `{"isPaymentReceived":true}` or `{"isPaymentReceived":false}` | Order with collection confirmed or undone. Only the flag changes |
| Cancelled | `DELETE /orders/42` | `{"id":42,"deleted":true}` |
| Archived | `PATCH /orders/42/restore` | `{"id":42,"deleted":false}`. The order is cancelled again |

Send no body for delivery, cancellation, deletion and restoration. Deleting or restoring pending or delivered orders returns 400. Retrying deletion or restoration confirms the requested state with 200. Keep the numeric ID for [recovery](../ORDER-RECOVERY.md). Archived orders return 404 on normal reads and are absent from counts and reports. Neither operation changes stock or movement history.

`GET /api/orders?page=1&limit=1` returns the following shape. `GET /api/orders/42` returns the order object directly.

```json
{
  "data": [{
    "id": 42, "orderNumber": "ORD-42", "orderId": "EXT-42", "status": "pending",
    "items": [
      {"id": 80, "productId": 5, "productImageUrl": null},
      {"id": 81, "productId": 6, "productImageUrl": "https://example.com/serum.jpg"}
    ]
  }],
  "meta": {"page": 1, "limit": 1, "total": 2, "totalPages": 2},
  "dateBasis": "createdAt"
}
```

Items are ordered by ascending order-item ID. For each product the server picks the image with the smallest `sortOrder`, breaking ties by ascending image ID regardless of image type. The URL reflects the current catalog. Missing products and missing images yield null. Use the first non-null URL across items, otherwise show a placeholder. No product lookup is required.

- Use numeric `id` in paths, generated `orderNumber` for display and client-supplied `orderId` as the external reference. `productId` and `adId` are internal IDs. Read expanded ad information from `ad`.
- Save pending edits first. Send a separate `PATCH /orders/:id/deliver` or `/cancel` with no body, or a status-only `PATCH /orders/:id`. Mixed patches return 400. Omit unchanged fields. Explicit null for a required field returns 400.
- `items` replaces the whole list. Allow price changes, quantity reductions and removals for existing lines at zero available stock. A delivered order accepts only `{ "isPaymentReceived": true }` or the corresponding false value.
- Inventory snapshot, history and adjustments use `GET /inventory`, `GET /inventory/movements` and `POST /inventory/adjust`.

## Imported orders

Example fields from `GET /api/orders/42`

```json
{"id":42,"orderNumber":"LEG-91","legacyOrderNumber":"91","legacyMongoId":"64a000000000000000000003","status":"delivered","address":null,"isPaymentReceived":null,"ad":null,"deliveredAt":null}
```

Use `legacyMongoId !== null` to identify imports in the new contract. Both legacy fields are nullable strings. The display reference uses the Mongo key if the old number was missing. Keep null address blank and show null payment as unknown. Never convert it to false. Unknown is excluded from both boolean filters and receivables.

For imported orders in any non-archived status, send an authenticated administrator request through a trusted server. The server must authorize the operator and attach `x-legacy-admin-token` matching backend `LEGACY_ADMIN_TOKEN`. Never put this secret in browser code. Example request to `PATCH /api/orders/42/legacy-details`

```json
{"address":"Beirut","isPaymentReceived":false,"adId":7}
```

Send any nonempty subset. Address must contain text, payment must be boolean and adId must identify an existing Nest ad. Null and extra fields are rejected. The response is the refreshed order, including the expanded ad. Example fields

```json
{"id":42,"status":"delivered","address":"Beirut","isPaymentReceived":false,"ad":{"id":7},"deliveredAt":null}
```

Use this operation for address, ad assignment and the initial payment decision. Once known, delivered payment can also be toggled via the regular PATCH. The admin operation returns 403 for absent or invalid credentials, 400 for native orders or invalid fields and 404 for missing ads or missing/archived orders.

`GET /api/reports` includes top-level `deliveredWithoutDate` for delivered orders in the **creation** cohort with unknown delivery time. Show this count alongside realized figures. These orders contribute to sales and profit on their creation dates. An explicitly uncollected undated delivery does contribute to all-time gross collections. It cannot match a delivery date range.

## Reporting

The dashboard requests its selected range, for example `GET /api/reports?range=custom&from=2026-12-01&to=2026-12-07`.

```json
{"dateBasis":"createdAt","collectionsDateBasis":"deliveredAt","summary":{"unreceivedOrders":2,"grossUnreceivedAmount":"62.00"}}
```

The amount sums stored customer totals including delivery charged for all visible delivered orders currently marked unpaid. It is gross USD before any courier deductions. The selected dates use delivery time from the start of the first Beirut day up to, excluding, the start of the next day after the range. This reflects current payment flags even for a historical range. Orders without a delivery timestamp cannot match dated collection filters.

The orders overview uses `GET /api/reports?range=max` across all dates, including undated delivered records. Neither table pagination nor search filters affect this amount. `GET /api/reports/collections` defaults to that same scope and returns the two fields at the top level. Display `"0.00"` as zero. Show an unavailable indicator for null, a missing metric or a failed request. Refresh both summaries after collection or undo.

- Read monetary strings as USD. Display `productProfit` for products after delivery expense, `profitBeforeAdvertising` for profit including charged delivery, and `customerTotal` for the customer bill. Legacy `top-products[].profit` includes charged delivery. Daily `sales` also includes charged delivery.
- Sales, profits, product and advertising results count only delivered orders and use the Beirut creation date, even when delivery time is unknown. Advertising performance returns both `dateBasis.orders` and `dateBasis.financials` as `createdAt`. Windsor spend retains its own date.
- Pass identical range parameters to `/reports`, `/reports/sales-by-day` and `/reports/sales-by-month`. Chart rows use `date` as a Beirut calendar key (YYYY-MM-DD or YYYY-MM) and include `deliveredOrders`. Compare like fields across endpoints. Chart `sales` matches summary `customerTotal`. Use `productRevenue` for sales excluding charged delivery.

- `GET /reports/collections` defaults to all current unreceived delivered orders. `summary.grossUnreceivedAmount` in `/reports` is restricted to the selected delivery dates. Both are gross amounts before any settlement deduction.
- Read `data`, `meta` and `summary` on both ad list routes. The performance summary covers the full ad filter even when the requested page is empty. `adsPage` and `adsLimit` select ads. `page` and `limit` select linked orders per ad.
- Show `GET /ads/sync-status` fields `lastSyncedAt`, `coverage` and `todayMayBePartial`. A stale sync response has `skippedAsStale: true`. Only Windsor daily rows contribute to spend.
