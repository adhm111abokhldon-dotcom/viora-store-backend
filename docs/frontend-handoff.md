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

- Use numeric `id` in paths, generated `orderNumber` for display and client-supplied `orderId` as the external reference. `productId` and `adId` are internal IDs. Read expanded ad information from `ad`.
- Save pending edits first. Send a separate `PATCH /orders/:id/deliver` or `/cancel` with no body, or a status-only `PATCH /orders/:id`. Mixed patches return 400. Omit unchanged fields. Explicit null for a required field returns 400.
- `items` replaces the whole list. Allow price changes, quantity reductions and removals for existing lines at zero available stock. A delivered order accepts only `{ "isPaymentReceived": true }` or the corresponding false value.
- Inventory snapshot, history and adjustments use `GET /inventory`, `GET /inventory/movements` and `POST /inventory/adjust`.

## Reporting

- Read monetary strings as USD. Display `productProfit` for products after delivery expense, `profitBeforeAdvertising` for profit including charged delivery, and `customerTotal` for the customer bill. Legacy `top-products[].profit` includes charged delivery. Daily `sales` also includes charged delivery.
- Realized figures and `summary.deliveredOrders` now use delivery date. The top-level `delivered` count in `/reports` still counts delivered members of the creation cohort. Use `orderStatusDateBasis` and `deliveryRateDateBasis` when labelling cohorts.
- In advertising performance, `dateBasis.orders` applies to `linkedOrders`, pending, cancelled and `cohortDeliveredOrders`. `dateBasis.financials` applies to delivered totals, daily results and product metrics. A delivery can contribute to the summary while its order was created outside the linked-orders period. Linked rows outside the realized set have null profit and allocation.
- `GET /reports/collections` defaults to all current unreceived delivered orders. `summary.grossUnreceivedAmount` in `/reports` is restricted to the selected delivery dates. Both are gross amounts before any settlement deduction.
- Read `data`, `meta` and `summary` on both ad list routes. The performance summary covers the full ad filter even when the requested page is empty. `adsPage` and `adsLimit` select ads. `page` and `limit` select linked orders per ad.
- Show `GET /ads/sync-status` fields `lastSyncedAt`, `coverage` and `todayMayBePartial`. A stale sync response has `skippedAsStale: true`. Only Windsor daily rows contribute to spend.
