# Product archive rollout

The new Product entity requires `products."archivedAt"`. Apply the schema change before starting the updated backend against a target database. Keep `synchronize` disabled. Stop writers, take a backup and verify the destination first.

```sql
SELECT current_database(), current_schema();
SELECT id, name FROM public.migrations ORDER BY id;
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'products'
  AND column_name = 'archivedAt';
SELECT count(*) AS products, sum("stockQuantity") AS units FROM public.products;
SELECT count(*) FROM public.purchases;
SELECT count(*) FROM public.purchase_items;
SELECT count(*) FROM public.inventory_movements;
```

## Database with existing tables and empty migration history

The local `viora_store` database has this layout. Running the full chain would attempt to recreate existing tables. Use a development environment with automatic migrations disabled. Verify that previous schema changes, including order cancellation, already exist. If the archive column is absent, the exact change from `1796800000006-ArchiveProducts.ts` for this schema is

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.products ADD COLUMN "archivedAt" timestamptz;
COMMIT;
```

This targeted upgrade leaves migration history untouched. Establish a separately audited baseline before enabling automatic migrations on such a database. An existing compatible column needs no second ALTER.

## Database managed by TypeORM

For a destination with recorded migrations through `1796800000005`, verify that only `ArchiveProducts1796800000006` is pending. From the backend, with DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD and DB_DATABASE configured for that destination, run

```sh
npm run build
npx typeorm migration:show -d dist/database/data-source.js
npm run migration:run
```

Choose only one upgrade path. Verify that the column is nullable timestamp with time zone, all existing products start with null archive dates and all preflight totals match. Check the [product API](api-reference.md#products), inventory history and a retired purchase route (404). The migration does not touch costs, invoices, stock, images or movements. Its down method refuses to drop the column while archived products exist.
