import { Injectable } from '@nestjs/common';

@Injectable()
export class FinanceService {
  toCents(value: string | number): number {
    return Math.round(Number(value) * 100);
  }

  fromCents(cents: number): string {
    return (cents / 100).toFixed(2);
  }

  calculateOrderFinancials(
    items: { unitSalePrice: string | number; quantity: number; unitCost: string | number }[],
    deliveryCharged: string | number,
    deliveryCost: string | number,
  ) {
    let productSalesCents = 0;
    let productCostCents = 0;

    for (const item of items) {
      productSalesCents += this.toCents(item.unitSalePrice) * item.quantity;
      productCostCents += this.toCents(item.unitCost) * item.quantity;
    }

    const deliveryChargedCents = this.toCents(deliveryCharged);
    const deliveryCostCents = this.toCents(deliveryCost);
    const productProfitCents = productSalesCents - productCostCents - deliveryCostCents;

    return {
      productSalesCents,
      productCostCents,
      deliveryChargedCents,
      deliveryCostCents,
      productProfitCents,
    };
  }

  allocateAdvertisingSpend(
    adSpendCents: number,
    orders: { orderId: number; productIds: string[] }[],
  ) {
    const allocationByOrder = new Map<number, number>();

    if (orders.length === 0) {
      return { allocationByOrder, unallocatedCents: adSpendCents };
    }

    const distinctProducts = new Set<string>();
    for (const order of orders) {
      for (const pid of order.productIds) {
        distinctProducts.add(pid);
      }
    }

    const distinctProductCount = distinctProducts.size;
    if (distinctProductCount === 0) {
      return { allocationByOrder, unallocatedCents: adSpendCents };
    }

    const perProductAllocation = this.allocateEvenly(adSpendCents, distinctProductCount);

    const productToOrders = new Map<string, number[]>();
    for (const order of orders) {
      for (const pid of order.productIds) {
        const orderIds = productToOrders.get(pid) ?? [];
        orderIds.push(order.orderId);
        productToOrders.set(pid, orderIds);
      }
    }

    const orderAllocations = new Map<number, number>();
    const productList = Array.from(distinctProducts);

    for (let pi = 0; pi < productList.length; pi++) {
      const pid = productList[pi];
      const orderIds = productToOrders.get(pid) ?? [];
      const productShareCents = perProductAllocation[pi];

      if (orderIds.length === 0) continue;

      const perOrderShares = this.allocateEvenly(productShareCents, orderIds.length);

      for (let oi = 0; oi < orderIds.length; oi++) {
        const orderId = orderIds[oi];
        const current = orderAllocations.get(orderId) ?? 0;
        orderAllocations.set(orderId, current + perOrderShares[oi]);
      }
    }

    let totalAllocated = 0;
    for (const [orderId, amount] of orderAllocations) {
      allocationByOrder.set(orderId, amount);
      totalAllocated += amount;
    }

    const unallocatedCents = adSpendCents - totalAllocated;
    return { allocationByOrder, unallocatedCents };
  }

  allocateEvenly(totalCents: number, count: number): number[] {
    if (count <= 0) return [];
    if (totalCents <= 0) return Array.from({ length: count }, () => 0);

    const baseShare = Math.floor(totalCents / count);
    const remainder = totalCents % count;
    const shares: number[] = Array.from({ length: count }, () => baseShare);

    for (let i = 0; i < remainder; i++) {
      shares[i] += 1;
    }

    return shares;
  }

  calculateProductProfit(
    productSalesCents: number,
    productCostCents: number,
    deliveryCostCents: number,
  ) {
    return {
      beforeAdsProfitCents: productSalesCents - productCostCents - deliveryCostCents,
    };
  }

  calculateNetProfit(
    beforeAdsProfitCents: number,
    advertisingSpendCents: number,
  ): number {
    return beforeAdsProfitCents - advertisingSpendCents;
  }

  calculateMargin(netProfitCents: number, revenueCents: number): number {
    if (revenueCents <= 0) return 0;
    return Math.round((netProfitCents / revenueCents) * 10000) / 100;
  }
}
