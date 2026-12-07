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
    return Math.round(Number(value) * 100);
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
    const productProfitCents = productSalesCents - productCostCents - deliveryCostCents;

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
    const products = new Map<string, Omit<
      AllocatedOrderProduct,
      | 'allocatedDeliveryCostCents'
      | 'allocatedDeliveryChargedCents'
      | 'productProfitCents'
      | 'profitBeforeAdvertisingCents'
    >>();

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
      left.productId.localeCompare(right.productId),
    );
    const weights = productRows.map((product) => product.productSalesCents);
    const allocatedDeliveryCosts = this.allocateProportionally(
      deliveryCostCents,
      weights,
    );
    const allocatedDeliveryCharged = this.allocateProportionally(
      deliveryChargedCents,
      weights,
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

  private allocateProportionally(totalCents: number, weights: number[]): number[] {
    if (weights.length === 0) {
      return [];
    }

    const normalizedWeights = weights.map((weight) => Math.max(0, weight));
    const totalWeight = normalizedWeights.reduce(
      (total, weight) => total + weight,
      0,
    );
    const shares = normalizedWeights.map((weight) =>
      totalWeight > 0
        ? Math.floor((totalCents * weight) / totalWeight)
        : Math.floor(totalCents / weights.length),
    );
    let remainingCents =
      totalCents - shares.reduce((total, share) => total + share, 0);

    const remainderOrder = normalizedWeights
      .map((weight, index) => ({
        index,
        remainder:
          totalWeight > 0
            ? (totalCents * weight) % totalWeight
            : 0,
      }))
      .sort((left, right) => right.remainder - left.remainder);

    for (const { index } of remainderOrder) {
      if (remainingCents === 0) {
        break;
      }
      shares[index] += 1;
      remainingCents -= 1;
    }

    return shares;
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
      for (const pid of order.productIds) {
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

    const productList = Array.from(distinctProducts).sort();
    const perProductAllocation = this.allocateEvenly(
      adSpendCents,
      distinctProductCount,
    );
    productList.forEach((productId, index) => {
      allocationByProduct.set(productId, perProductAllocation[index] ?? 0);
    });

    const productToOrders = new Map<string, number[]>();
    for (const order of orders) {
      for (const pid of order.productIds) {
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
