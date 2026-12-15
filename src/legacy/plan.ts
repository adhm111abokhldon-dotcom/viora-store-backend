import { formatDateInTimeZone } from '../common/date-range.js';
import type { SourceData } from './source.js';

type Quantity = { productId: number; quantity: number };
export type Mapping = {
  products: { mongoProductId: string; productId: number }[];
  reservePending?: { mongoOrderId: string; items: Quantity[] }[];
};
export type CatalogRow = {
  id: number;
  name: string;
  stockQuantity: number;
  isAvailable: boolean;
};
export type Existing = {
  legacyMongoId: string | null;
  legacyOrderNumber: string | null;
  orderNumber: string | null;
  orderId: string;
};

const keyPattern = /^[a-f0-9]{24}$/;
const positive = (n: number) =>
  Number.isSafeInteger(n) && n > 0 && n <= 2147483647;
export const validText = (v: string, max: number) =>
  typeof v === 'string' &&
  v.trim().length > 0 &&
  v.length <= max &&
  !v.includes('\0');
const instant = (date: Date) =>
  date instanceof Date && Number.isFinite(date.getTime());
const cents = (v: number) => Math.round(v * 100);
export const validMoney = (v: number) =>
  typeof v === 'number' &&
  v >= 0 &&
  v < 100000000 &&
  Math.abs(v - cents(v) / 100) < 1e-7;
function quantities(items: Quantity[]) {
  return items
    .map((i) => i.productId + ':' + i.quantity)
    .sort()
    .join(',');
}

export function validateMapping(value: unknown): asserts value is Mapping {
  const config = value as Mapping;
  if (
    !Array.isArray(config?.products) ||
    config.products.some(
      (row) =>
        !keyPattern.test(row?.mongoProductId) || !positive(row.productId),
    )
  ) {
    throw new Error('Invalid products mapping');
  }
  const reserve = config.reservePending ?? [];
  if (
    !Array.isArray(reserve) ||
    reserve.some(
      (row) =>
        !keyPattern.test(row?.mongoOrderId) ||
        !Array.isArray(row.items) ||
        !row.items.length ||
        row.items.some((i) => !positive(i?.productId) || !positive(i.quantity)),
    ) ||
    new Set(reserve.map((r) => r.mongoOrderId)).size !== reserve.length
  ) {
    throw new Error('Invalid pending reservation instructions');
  }
}

export function planImport(
  source: SourceData,
  mapping: Mapping,
  catalog: CatalogRow[],
  existing: Existing[],
) {
  validateMapping(mapping);
  const targets = new Map(catalog.map((p) => [p.id, p]));
  const links = new Map<string, Set<number>>();
  for (const { mongoProductId, productId } of mapping.products) {
    const ids = links.get(mongoProductId) ?? new Set<number>();
    ids.add(productId);
    links.set(mongoProductId, ids);
  }
  const products = new Map(source.products.map((p) => [String(p._id), p]));
  const reserve = new Map(
    mapping.reservePending?.map((r) => [r.mongoOrderId, quantities(r.items)]),
  );
  const available = new Map(
    catalog.map((p) => [p.id, p.isAvailable ? p.stockQuantity : 0]),
  );
  const keys = new Set(existing.map((o) => o.legacyMongoId));
  const numbers = new Set(
    existing.flatMap((o) => [o.orderNumber, o.legacyOrderNumber, o.orderId]),
  );
  const counts = new Map<number, number>();
  for (const o of source.orders) {
    if (o.orderNumber != null)
      counts.set(o.orderNumber, (counts.get(o.orderNumber) ?? 0) + 1);
  }

  const created: string[] = [];
  const delivered: string[] = [];
  const byMonth: Record<string, Record<string, number>> = {};
  const byStatus: Record<string, number> = {
    Pending: 0,
    Delivered: 0,
    Cancelled: 0,
    invalid: 0,
  };
  const missingDelivery: string[] = [];
  const missingNumbers: string[] = [];
  const conflicts: string[] = [];
  const pending: string[] = [];
  const pendingReview: {
    mongoOrderId: string;
    orderNumber: string | null;
    items: Quantity[];
  }[] = [];
  const skippedExisting: string[] = [];
  const blocked: { id: string; reasons: string[] }[] = [];
  const discrepancies: {
    id: string;
    sourceTotal: number;
    computedTotal: string;
  }[] = [];
  const problems = new Map<
    string,
    {
      mongoProductId: string;
      name?: string;
      productNumber?: number;
      targets: number[];
      reason: string;
    }
  >();
  const ready = [];

  for (const o of source.orders) {
    const id = String(o._id);
    const reasons = new Set<string>();
    const status = ['Delivered', 'Cancelled', 'Pending'].includes(o.status)
      ? o.status
      : 'invalid';
    byStatus[status]++;
    if (!keyPattern.test(id) || status === 'invalid')
      reasons.add('invalid key or status');
    if (instant(o.createdAt)) {
      created.push(o.createdAt.toISOString());
      const month = formatDateInTimeZone(o.createdAt).slice(0, 7);
      const bucket = (byMonth[month] ??= {});
      bucket[status] = (bucket[status] ?? 0) + 1;
    } else reasons.add('invalid createdAt');
    if (o.deliveredAt != null) {
      if (instant(o.deliveredAt)) delivered.push(o.deliveredAt.toISOString());
      else reasons.add('invalid deliveredAt');
    } else if (status === 'Delivered') missingDelivery.push(id);
    if (o.updatedAt != null && !instant(o.updatedAt))
      reasons.add('invalid updatedAt');
    if (status === 'Pending') pending.push(id);
    if (keys.has(id)) {
      skippedExisting.push(id);
      continue;
    }
    const number = o.orderNumber == null ? null : String(o.orderNumber);
    if (!number) missingNumbers.push(id);
    else if (!Number.isSafeInteger(o.orderNumber) || Number(number) < 1)
      reasons.add('invalid order number');
    const reference = 'LEG-' + (number ?? id);
    if (
      numbers.has(reference) ||
      numbers.has(number ?? id) ||
      (o.orderNumber != null && (counts.get(o.orderNumber) ?? 0) > 1)
    ) {
      conflicts.push(id);
      reasons.add('number conflict');
    }
    if (
      !validText(o.customer, 150) ||
      !validText(o.phone, 30) ||
      (o.address != null && typeof o.address !== 'string')
    )
      reasons.add('invalid customer fields');
    const charged = o.deliveryCharged === undefined ? 0 : o.deliveryCharged;
    const cost = o.deliveryCost === undefined ? 0 : o.deliveryCost;
    if (![charged, cost, o.total].every(validMoney))
      reasons.add('invalid or sub-cent money');
    let total = cents(charged);
    const lines = [];
    if (!Array.isArray(o.items) || !o.items.length)
      reasons.add('missing lines');
    for (const item of Array.isArray(o.items) ? o.items : []) {
      if (
        !item ||
        !positive(item.quantity) ||
        !validText(item.name, 150) ||
        !validMoney(item.unitPrice) ||
        !validMoney(item.unitCost)
      ) {
        reasons.add('invalid line or sub-cent value');
        continue;
      }
      total += cents(item.unitPrice) * item.quantity;
      const mongoProductId = String(item.productId);
      const ids = [...(links.get(mongoProductId) ?? [])];
      const product = products.get(mongoProductId);
      if (ids.length !== 1 || !targets.has(ids[0])) {
        const reason =
          ids.length > 1
            ? 'ambiguous mapping'
            : ids.length
              ? 'missing destination product'
              : 'unmapped product';
        problems.set(mongoProductId, {
          mongoProductId,
          name: product?.name ?? item.name,
          productNumber: product?.productNumber,
          targets: ids,
          reason,
        });
        reasons.add(reason);
        continue;
      }
      lines.push({
        productId: ids[0],
        name: item.name,
        quantity: item.quantity,
        price: item.unitPrice.toFixed(2),
        cost: item.unitCost.toFixed(2),
      });
    }
    if (total !== cents(o.total) || total >= 10000000000) {
      discrepancies.push({
        id,
        sourceTotal: o.total,
        computedTotal: (total / 100).toFixed(2),
      });
      reasons.add('total mismatch or overflow');
    }
    if (status === 'Pending') {
      if (lines.length === o.items?.length)
        pendingReview.push({
          mongoOrderId: id,
          orderNumber: number,
          items: lines.map(({ productId, quantity }) => ({
            productId,
            quantity,
          })),
        });
      if (reserve.get(id) !== quantities(lines))
        reasons.add('pending reservation not reconciled');
      if (new Set(lines.map((l) => l.productId)).size !== lines.length)
        reasons.add('duplicate pending product');
      if (lines.some((l) => (available.get(l.productId) ?? 0) < l.quantity))
        reasons.add('insufficient stock');
    }
    if (reasons.size) {
      blocked.push({ id, reasons: [...reasons] });
      continue;
    }
    if (status === 'Pending')
      for (const l of lines)
        available.set(l.productId, available.get(l.productId)! - l.quantity);
    ready.push({
      id,
      number,
      reference,
      orderId: number ?? id,
      status: status.toLowerCase(),
      customer: o.customer,
      phone: o.phone,
      address: o.address?.trim() ? o.address : null,
      createdAt: o.createdAt.toISOString(),
      deliveredAt: o.deliveredAt?.toISOString() ?? null,
      updatedAt: (o.updatedAt ?? o.createdAt).toISOString(),
      total: (total / 100).toFixed(2),
      charged: charged.toFixed(2),
      cost: cost.toFixed(2),
      lines,
    });
  }

  function bounds(values: string[]) {
    values.sort();
    return { earliest: values[0] ?? null, latest: values.at(-1) ?? null };
  }
  return {
    ready,
    report: {
      sourceCount: source.orders.length,
      byStatus,
      byCreationMonthBeirut: byMonth,
      createdAt: bounds(created),
      deliveredAt: bounds(delivered),
      deliveredMissingDeliveredAt: missingDelivery,
      missingNumbers,
      numberingConflicts: conflicts,
      financialDiscrepancies: discrepancies,
      unmatchedProducts: [...problems.values()],
      pending,
      pendingReview,
      blocked,
      skippedExisting,
      eligible: ready.length,
      pendingToReserve: ready
        .filter((o) => o.status === 'pending')
        .map((o) => ({
          id: o.id,
          items: o.lines.map(({ productId, quantity }) => ({
            productId,
            quantity,
          })),
        })),
    },
  };
}
