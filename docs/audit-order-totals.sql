-- Confirm arithmetic discrepancies only. Even an exact line match is a lead,
-- never proof of which line or stock movement (if any) should be reversed.
WITH totals AS (
  SELECT o.id, o."orderNumber", o."orderId", o.status, o."totalAmount",
         o."deliveryCharged", count(i.id) AS line_count,
         coalesce(sum(i."unitSalePrice" * i.quantity), 0) + o."deliveryCharged" AS expected
  FROM orders o
  LEFT JOIN order_items i ON i."orderId" = o.id
  GROUP BY o.id
), mismatches AS (
  SELECT *, expected - "totalAmount" AS difference
  FROM totals WHERE expected <> "totalAmount"
)
SELECT m.*, true AS confirmed_total_mismatch,
       coalesce(candidate.item_ids, ARRAY[]::integer[]) AS suspected_extra_item_ids,
       coalesce(candidate.has_matching_release, false) AS matching_stock_release_found
FROM mismatches m
LEFT JOIN LATERAL (
  SELECT array_agg(i.id ORDER BY i.id) AS item_ids,
         bool_or(EXISTS (
           SELECT 1 FROM inventory_movements v
           WHERE v.type = 'order_update' AND v."referenceId" = m.id
             AND v."productId" = i."productId" AND v."quantityChange" = i.quantity
         )) AS has_matching_release
  FROM order_items i
  WHERE i."orderId" = m.id AND m.difference > 0
    AND i."unitSalePrice" * i.quantity = m.difference
) candidate ON true
ORDER BY m.id;
