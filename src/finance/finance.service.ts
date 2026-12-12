import { Injectable } from '@nestjs/common';

export interface OrderFinancialInput {
  quantity: number;
  unitSalePrice: string | number;
  unitCost: string | number;
}

export interface OrderProductInput extends OrderFinancialInput {
  productId: string | number;
  productName: string;
}

export interface AllocatedOrderProduct {
  productId: string;
  productName: string;
  quantity: number;
  productSalesCents: number;
  productCostCents: number;
  allocatedDeliveryCostCents: number;
  allocatedDeliveryChargedCents: number;
  productProfitCents: number;
  profitBeforeAdvertisingCents: number;
}

@Injectable()
export class FinanceService {
  toCents(value: string | number): number {
    // Shift the decimal before rounding (e.g. 1.005 -> 100.5).
    const [digits, exponent = '0'] = Number(value).toString().split('e');
    return Math.round(Number(`${digits}e${Number(exponent) + 2}`));
  }

  fromCents(cents: number): string {
    return (cents / 100).toFixed(2);
  }

  calculateOrderFinancials(
    items: OrderFinancialInput[],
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
    const productProfitCents =
      productSalesCents - productCostCents - deliveryCostCents;

    return {
      productSalesCents,
      productCostCents,
      deliveryChargedCents,
      deliveryCostCents,
      productProfitCents,
      totalRevenueCents: productSalesCents + deliveryChargedCents,
      totalCostCents: productCostCents + deliveryCostCents,
      profitBeforeAdvertisingCents:
        productSalesCents +
        deliveryChargedCents -
        productCostCents -
        deliveryCostCents,
    };
  }

  allocateOrderProducts(
    items: OrderProductInput[],
    deliveryCostCents: number,
    deliveryChargedCents: number,
  ): AllocatedOrderProduct[] {
    const products = new Map<
      string,
      Omit<
        AllocatedOrderProduct,
        | 'allocatedDeliveryCostCents'
        | 'allocatedDeliveryChargedCents'
        | 'productProfitCents'
        | 'profitBeforeAdvertisingCents'
      >
    >();

    for (const item of items) {
      const productId = String(item.productId);
      const product = products.get(productId) ?? {
        productId,
        productName: item.productName,
        quantity: 0,
        productSalesCents: 0,
        productCostCents: 0,
      };

      product.quantity += item.quantity;
      product.productSalesCents +=
        this.toCents(item.unitSalePrice) * item.quantity;
      product.productCostCents += this.toCents(item.unitCost) * item.quantity;
      products.set(productId, product);
    }

    const productRows = Array.from(products.values()).sort((left, right) =>
      left.productId.localeCompare(right.productId, 'en', { numeric: true }),
    );
    const units = productRows.map((product) => product.quantity);
    const allocatedDeliveryCosts = this.allocateByUnit(
      deliveryCostCents,
      units,
    );
    const allocatedDeliveryCharged = this.allocateByUnit(
      deliveryChargedCents,
      units,
    );

    return productRows.map((product, index) => {
      const allocatedDeliveryCostCents = allocatedDeliveryCosts[index] ?? 0;
      const allocatedDeliveryChargedCents =
        allocatedDeliveryCharged[index] ?? 0;
      const productProfitCents =
        product.productSalesCents -
        product.productCostCents -
        allocatedDeliveryCostCents;

      return {
        ...product,
        allocatedDeliveryCostCents,
        allocatedDeliveryChargedCents,
        productProfitCents,
        profitBeforeAdvertisingCents:
          productProfitCents + allocatedDeliveryChargedCents,
      };
    });
  }

  // Equivalent to splitting by individual units in product ID order, without
  // allocating a potentially large array for every unit on a line.
  private allocateByUnit(cents: number, quantities: number[]) {
    const count = quantities.reduce((sum, qty) => sum + qty, 0);
    if (!count) return [];
    const base = Math.floor(cents / count);
    let remaining = cents % count;
    return quantities.map((qty) => {
      const extra = Math.min(qty, remaining);
      remaining -= extra;
      return base * qty + extra;
    });
  }

  allocateAdvertisingSpend(
    adSpendCents: number,
    orders: { orderId: number; productIds: string[] }[],
  ) {
    const allocationByOrder = new Map<number, number>();
    const allocationByProduct = new Map<string, number>();

    if (orders.length === 0) {
      return {
        allocationByOrder,
        allocationByProduct,
        unallocatedCents: adSpendCents,
      };
    }

    const distinctProducts = new Set<string>();
    for (const order of orders) {
      for (const pid of new Set(order.productIds)) {
        distinctProducts.add(pid);
      }
    }

    const distinctProductCount = distinctProducts.size;
    if (distinctProductCount === 0) {
      return {
        allocationByOrder,
        allocationByProduct,
        unallocatedCents: adSpendCents,
      };
    }

    const productList = Array.from(distinctProducts).sort((a, b) =>
      a.localeCompare(b, 'en', { numeric: true }),
    );
    const perProductAllocation = this.allocateEvenly(
      adSpendCents,
      distinctProductCount,
    );
    productList.forEach((productId, index) => {
      allocationByProduct.set(productId, perProductAllocation[index] ?? 0);
    });

    const productToOrders = new Map<string, number[]>();
    for (const order of orders) {
      for (const pid of new Set(order.productIds)) {
        const orderIds = productToOrders.get(pid) ?? [];
        orderIds.push(order.orderId);
        productToOrders.set(pid, orderIds);
      }
    }

    const orderAllocations = new Map<number, number>();
    for (let pi = 0; pi < productList.length; pi++) {
      const pid = productList[pi];
      const orderIds = (productToOrders.get(pid) ?? []).sort((a, b) => a - b);
      const productShareCents = perProductAllocation[pi];

      if (orderIds.length === 0) continue;

      const perOrderShares = this.allocateEvenly(
        productShareCents,
        orderIds.length,
      );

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
    return {
      allocationByOrder,
      allocationByProduct,
      unallocatedCents,
    };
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
      beforeAdsProfitCents:
        productSalesCents - productCostCents - deliveryCostCents,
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
