# Frontend Handoff

## Product Contracts

- `GET /api/products` is now the admin catalog and returns `costPrice`, `stockQuantity`, `isVisible`, `isAvailable` and image objects.
- Use `GET /api/products/storefront` and `GET /api/products/storefront/:slug` for customer-facing pages.
- `POST /api/products` supports JSON product creation.
- Search and slug retrieval use separate admin/public needs: keep `GET /products/search` for admin, and use storefront route for public.

## Inventory

- The frontend should call `GET /api/inventory` for the stock snapshot instead of relying on product fields alone.
- `GET /api/inventory/movements` provides paginated history.
- Manual adjustments use `POST /api/inventory/adjust`.

## Orders

- The order item and linked-ad shape uses internal fields `productId` and `adId`.
- Use `ad` for expanded ad details when returned.
- Cancel/deliver actions are separate `PATCH` routes.

## Pagination and Dates

- List endpoints return `{ data, meta: { total, page, limit, totalPages } }`.
- Date-only `to` values include the whole selected day in order and report queries.
- `/ads` response is wrapped from `findPage`; `/ads` frontend should read `data` and `summary`.

## Frontend Changes Required

- The add-product page may now call `POST /api/products`; it is no longer intentionally unavailable.
- Inventory can add movement and adjustment UI; the backend now exposes data.
- If public storefront screens consume `/api/products`, switch to `/api/products/storefront`.
- No frontend authentication changes are represented by this backend change.

## Remaining Limitations

- Authentication and authorization are not implemented.
- Product deletion is not exposed; use visibility updates for catalog removal.
- Purchase editing does not add new products.
- Windsor impression, click and message fields are not populated unless Windsor supplies and the service maps them in future changes.
