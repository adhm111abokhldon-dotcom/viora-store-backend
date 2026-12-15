# Local orders schema

This procedure only covers a local database previously created by TypeORM synchronization with an empty migration history. The observed schema already includes `orders.deletedAt` and matches the current entities except for the changes in `LegacyOrders1796800000004`. Do not run the initial migration chain on existing tables or mark migrations as applied without auditing their effects.

Check the connection and schema before any changes. Keep a backup and stop local writers. Use a disposable copy first.

```sql
SELECT current_database(), current_schema();
SELECT * FROM public.migrations ORDER BY id;
SELECT column_name, data_type, character_maximum_length, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'orders'
  AND column_name IN ('orderId', 'deletedAt', 'legacyMongoId', 'legacyOrderNumber',
                      'address', 'isPaymentReceived');
SELECT count(*) AS orders, count(*) FILTER (WHERE "orderId" IS NULL) AS missing,
       max(length("orderId")) AS maximum_length
FROM public.orders;
```

Only for the reviewed starting state with `orderId varchar(10) NOT NULL`, zero missing references and both legacy columns absent, the following is the in-place upgrade from the existing migration. The two new keys and nullable fields are required by the current entity. This operation does not import any orders.

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.orders
  ADD COLUMN "legacyMongoId" varchar(24) UNIQUE,
  ADD COLUMN "legacyOrderNumber" varchar(20) UNIQUE,
  ALTER COLUMN "orderId" TYPE varchar(24),
  ALTER COLUMN address DROP NOT NULL,
  ALTER COLUMN "isPaymentReceived" DROP NOT NULL;
COMMIT;
```

Recheck the counts, maximum length, nullability and existing ID/reference pairs against the backup. Start in development mode and check the order list and detail routes. Local startup runs no DDL. This targeted upgrade does not establish migration history. A future transition to managed migrations requires a separately verified baseline.
