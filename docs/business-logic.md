# Viora Store business rules

## Orders and inventory

An order starts as `pending` with a generated unique `orderNumber` such as `ORD-42`. The database key is `id`. The client supplies a separate `orderId` of up to ten characters. Stock is reserved immediately.

An edit locks the parent row before reading lines. The service locks all old and new product IDs in ascending order before checking availability and taking snapshots. The stock change is the previous quantity minus the requested quantity. Price changes and reductions work even at zero availability. Duplicate product inputs merge only if their sale price matches. A retained line keeps its name and cost. A new line takes them from the locked product.

The transaction explicitly saves and removes lines, rereads them to calculate `totalAmount`, and saves the parent without a cascading collection. Each nonzero stock change creates a signed movement with its source ID. A failed edit rolls back lines, totals, stock and movements together.

Pending orders can be delivered or cancelled. Delivered orders can be cancelled. Delivery sets `deliveredAt` once without another deduction. Cancellation restores each item quantity once, including imported deliveries, without refunding payment. It retains the original financial and delivery snapshots. Repeating cancellation succeeds without a second movement. Delivered details allow customer name, phone, address, external reference and ad attribution changes without changing stock or financial snapshots. Payment changes are separate. Payment status never changes profit or inventory.

## Purchases and product cost

New products start hidden with zero stock. The invoice creates the positive `purchase` movement. Existing product IDs must be unique within an invoice. Editing applies the replacement quantity minus the old quantity for each affected product. An unchanged quantity creates no movement even after a sale. Deletion subtracts all invoice quantities. A negative result rejects the transaction.

After insertion, replacement or deletion of lines, the current cost for each affected product is the unit cost from the remaining invoice with the greatest `purchaseDate`, then the greatest numeric purchase `id`. Purchase delivery fees stay separate. Without a remaining invoice, the non-null column keeps its last known value. There is no documented replacement cost in this case. Historical order snapshots stay unchanged.

Invoice upload precedes creation. A failed creation removes the upload. Deletion removes the image only after commit and logs cleanup failures with the public ID. The JSON edit contract preserves the existing image.

## Financial fields

Amounts are USD, calculated in cents or PostgreSQL exact numeric sums and returned as two-decimal strings. Only delivered orders contribute to sales, including those with unknown delivery times.

| Field | Calculation |
| --- | --- |
| `productRevenue` | Sum of snapshot sale price × quantity |
| `productCost` | Sum of snapshot cost × quantity |
| `deliveryCharged` | Fee collected from the customer |
| `deliveryCost`, `actualDeliveryCost` | Actual delivery expense |
| `customerTotal`, order `totalAmount`, daily `sales` | Product revenue + delivery charged |
| `productProfit` | Product revenue − product cost − actual delivery cost |
| `profitBeforeAdvertising`, ads `ordersProfit` | Product profit + delivery charged |
| `advertisingSpend` | All Windsor daily spend for the selected period, including unallocated spend |
| `netProfitAfterAdvertising`, ads `netProfit` | Order profit before advertising − spend. Product rows deduct their allocated share |
| `grossUnreceivedAmount` | Sum of stored totals for delivered orders whose current `isPaymentReceived` is false, before settlement or commission |

The courier settlement formula remains undefined. The collections figure is a current balance. It cannot reconstruct a historical settlement date.

## Dates

Timestamps use UTC storage. Date-only inputs and daily grouping use `Asia/Dubai`. Local days start inclusively and end at the first instant of the next local day, at UTC+4 throughout the year. Calendar columns such as purchase date and Windsor spend date compare directly to the inclusive dates.

- Sales and profit summaries, product metrics, advertising revenue and daily and monthly charts filter delivered orders by `createdAt` in Dubai. An order delivered later contributes to its creation period. A null `deliveredAt` does not affect sales eligibility.
- Order lists, status counts and delivery rate use `createdAt` across statuses. Dated courier collection filters still use `deliveredAt`.
- Spend uses Windsor's source date. Daily spend appears on that day even if delivery occurs on another day.

## Exact allocations

Split delivery expense and delivery charged separately and equally across sold units including gifts. For a 4.01 expense across three units, two units of the smaller product ID receive 1.34 each and the third receives 1.33. Remainder cents go to the earliest units in ascending numeric product ID order. This confirmed store rule replaces the previous revenue weighting.

The project's `FinanceService.allocateAdvertisingSpend` tests define the period-level allocation. Sum daily spend per ad for the entire filter, divide equally among distinct products in that ad's eligible delivered orders, then divide each product share equally among orders containing it. Remainders follow product ID then order ID. With 10.01 spent and orders [A, B] and [A], products receive 5.01 and 5.00, and orders receive 7.51 and 2.50. With no eligible products, the entire amount is unallocated. Both reports and ad performance use these functions.

## Windsor

Only `windsor_ad_daily_spend` feeds spend metrics. The legacy manual expense table is excluded. AED is divided by `WINDSOR_AED_TO_USD_RATE` (default 3.67) and converted to USD cents. A sync groups supplied rows by external ad and day, upserts those amounts, and refreshes the cached total from persisted days.

Each request obtains a database sequence number before fetching. The last applied number and the ad writes commit together. A delayed older response cannot overwrite a newer commit. This assumes the configured single Windsor source. No transaction spans the network call.

The [Windsor API reference](https://windsor.ai/documentation/reference/api/) describes a JSON `data` array. An array alone leaves coverage unknown. The importer recognizes HTTP 206 and explicit partial or continuation signals as partial. An explicit complete flag is informational. Missing rows are preserved for every response. An explicit dated zero updates the amount. Today's figures may still change. The repository exposes a sync endpoint and contains no scheduled job. External scheduling is unverified.
