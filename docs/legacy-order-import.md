p# Importing legacy Viora orders

Run from the Nest repository with Node and npm. Use a disposable PostgreSQL destination for rehearsal. The schema must already contain the project migrations through `1796800000004-LegacyOrders`. Provision that database separately. The import command never boots Nest, loads an app .env, synchronizes schema or runs migrations.

Inject these environment variables into the process using a secret manager.

- `LEGACY_MONGO_URI` contains credentials for a dedicated reader. `LEGACY_MONGO_USER` is its expected login and `LEGACY_MONGO_DB` is the legacy Viora database. For both modes the driver checks connectionStatus before reading anything from the collections. It requires a single authenticated identity with exactly the role `read` on that database. Do not reuse application credentials. The only collection operations are projected reads on `orders` and `products`.
- `LEGACY_DESTINATION_URL` is an explicit `postgresql://user:password@host:port/database` URI without query parameters. URL-encode credentials. Set `LEGACY_DESTINATION_TLS=true` for verified TLS. Use a read-only PostgreSQL account for preview when available. The dry run also forces a read-only PostgreSQL transaction. Check the printed host and database before applying. Keep secrets and real mapping files outside the repository.

## Prepare missing historical products

From the shell holding the same four exported variables used for the order preview, run

```bash
npm run import:catalog -- --dry-run
```

This command compiles into `build/catalog`. It requires Mongo database `test` and an explicit local PostgreSQL URL for `viora_store`. Preview is the default and never creates a table, file of mappings or product. It reads product references from Delivered and Cancelled orders only. No customer information, campaign fields or stock are requested. Review `wouldCreate`, `existing` and `unresolved`. The preview's `mapping` only includes IDs already assigned by PostgreSQL. Never invent destination IDs.

The source product supplies name, cost and sale price. The code uses `LEG-<productNumber>` and `legacy-<Mongo ObjectId>` for the unique catalog number and slug. Names never determine identity. Missing references, bad numbers, invalid prices, conflicts or missing names prevent 'approval'. Products 1 and 2 are excluded. A clean report includes a `reviewId` calculated from the plan.

For a **later approved catalog apply** use the exact reviewId and a new output path. An updated plan requires another review.

```bash
npm run import:catalog -- --apply --review <reviewId> --mapping ../viora-catalog-reviewed.json
```

On first insertion, the transaction creates `public.legacy_product_links` with a Mongo ID primary key and a unique PostgreSQL product foreign key. It creates hidden, unavailable products at zero stock without invoices or movements. Existing links are reused without edits. No orders are created. The command prints the resulting mapping and saves it after commit without overwriting an existing file. If file creation fails, recover the mapping from the printed report or a fresh preview. Review that file before using it for order preview. It always has an empty `reservePending`.

## Preview orders

Use the reviewed mapping path in the commands below. For manual matching, start with an empty UTF-8 JSON file containing `{"products":[],"reservePending":[]}`. Review unmatched source IDs, names and product numbers against the destination catalog. Only explicit links are used. Example with invented IDs

```json
{
  "products": [
    { "mongoProductId": "64a000000000000000000001", "productId": 17 }
  ],
  "reservePending": []
}
```

```powershell
npm run build
npm run import:orders -- --mapping ../viora-map.json
# Equivalent explicit preview
npm run import:orders -- --mapping ../viora-map.json --dry-run
# Only after review, on the isolated destination
npm run import:orders -- --mapping ../viora-map.json --apply
```

Both modes read the source again and print a plan before inserting. Run during a stable source window. The tool loads the projected records in memory. Review status totals, Beirut creation months, UTC date bounds, missing delivery dates, missing or conflicting numbers, mapping issues, pending orders, existing keys and financial discrepancies. The customer total is the sum of quantity times historical price plus delivery charged. Delivery expense is stored separately. Values outside destination precision, conflicting numbers, mismatches and unresolved links block the entire affected order. Apply writes only eligible orders in one transaction. Check the final imported count after commit. A database error rolls back the batch.

PostgreSQL generates IDs. The Mongo key is unique even after archival. Repeating the command skips existing keys without updating any values. The original number appears in `legacyOrderNumber`, `orderId` and the display reference `LEG-<number>`. For older unnumbered records the latter two use the Mongo ID and `legacyOrderNumber` stays null. No campaign field is read. No purchase invoice is created. Delivered and cancelled rows leave stock and movements untouched.

## Pending reservations

`pending` lists all pending keys. `pendingReview` shows mapped quantities for new rows. Reconcile each against physical and available inventory. Leave any already deducted or uncertain reservation out of the file. Only when a **new deduction is required** add an explicit instruction such as

```json
"reservePending": [{"mongoOrderId":"64a000000000000000000002","items":[{"productId":17,"quantity":2}]}]
```

Preview again. Only exact quantities with distinct available products and sufficient stock qualify. Check `pendingToReserve`. The insertion and current stock reservation commit together under product locks. Cancellation then releases those units once. There is no option to assume an existing reservation without proof.

## Historical reporting

The importer writes the source instants in UTC, retaining milliseconds. Creation filters use Beirut calendar days. A delivered order without a delivery date stays delivered and appears in `deliveredMissingDeliveredAt`. It contributes to sales and profits on its original Beirut creation date. No delivery timestamp is inferred. See [frontend handoff](frontend-handoff.md#imported-orders) for the missing-date indicator, unknown collection state and administrator completion API.

LEGACY_MONGO_URI="mongodb://read:adhm1234@ac-zygd5hm-shard-00-00.djoocsw.mongodb.net:27017,ac-zygd5hm-shard-00-01.djoocsw.mongodb.net:27017,ac-zygd5hm-shard-00-02.djoocsw.mongodb.net:27017/?ssl=true&replicaSet=atlas-4l9j5a-shard-0&authSource=admin"
LEGACY_MONGO_USER="read"
LEGACY_MONGO_DB="test"
