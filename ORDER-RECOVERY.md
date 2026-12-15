# Recoverable order deletion

Both actions accept an empty body. Repeating either action after success returns the same confirmation without rewriting the row. Unknown IDs return 404. Pending and delivered orders return 400.

Apply migration 1796800000003 before serving requests. DELETE /api/orders/:id accepts cancelled orders only. Cancel pending orders first to release inventory once. Delivered orders stay in financial history. A successful deletion returns the id and deleted=true. Keep the numeric id from the response or detail URL.

To recover, PATCH /api/orders/:id/restore with no body. This clears deletedAt and returns deleted=false. The order remains cancelled. Both operations lock the order and preserve lines and stock history. Archived rows disappear from lists, details, counts and advertising cohorts until restored. Neither operation changes delivered sales, profit or collections. There is no automatic purge. Rolling back the column makes archived rows visible again.
