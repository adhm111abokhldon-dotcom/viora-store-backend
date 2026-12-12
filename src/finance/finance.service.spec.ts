import { Test, TestingModule } from '@nestjs/testing';
import { FinanceService } from './finance.service.js';

describe('FinanceService', () => {
  let service: FinanceService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [FinanceService],
    }).compile();

    service = module.get<FinanceService>(FinanceService);
  });

  describe('toCents / fromCents', () => {
    it('converts decimal to cents and back', () => {
      expect(service.toCents('18.50')).toBe(1850);
      expect(service.toCents(18.5)).toBe(1850);
      expect(service.fromCents(1850)).toBe('18.50');
    });

    it('handles rounding correctly', () => {
      expect(service.toCents('1.005')).toBe(101);
      expect(service.toCents('0.005')).toBe(1); // rounds up
      expect(service.toCents('0.004')).toBe(0); // rounds down
    });
  });

  describe('calculateOrderFinancials', () => {
    it('calculates product sales excluding deliveryCharged', () => {
      const result = service.calculateOrderFinancials(
        [
          { unitSalePrice: '18.00', quantity: 2, unitCost: '6.00' },
          { unitSalePrice: '15.00', quantity: 1, unitCost: '5.00' },
        ],
        5.0, // deliveryCharged
        4.0, // deliveryCost
      );

      expect(result.productSalesCents).toBe(5100); // 18*2 + 15*1 = 51
      expect(result.productCostCents).toBe(1700); // 6*2 + 5*1 = 17
      expect(result.deliveryChargedCents).toBe(500); // 5.00
      expect(result.deliveryCostCents).toBe(400); // 4.00
      expect(result.productProfitCents).toBe(3000); // 51 - 17 - 4 = 30... wait
      // productSales - productCost - deliveryCost = 51 - 17 - 4 = 30 -> 3000 cents
      expect(result.productProfitCents).toBe(3000);
      expect(result.profitBeforeAdvertisingCents).toBe(3500);
    });

    it('supports decimal sale prices', () => {
      const result = service.calculateOrderFinancials(
        [{ unitSalePrice: '15.50', quantity: 2, unitCost: '6.00' }],
        0,
        0,
      );

      expect(result.productSalesCents).toBe(3100); // 15.50 * 2 = 31.00
      expect(result.productCostCents).toBe(1200); // 6.00 * 2 = 12.00
      expect(result.productProfitCents).toBe(1900); // 31 - 12 - 0 = 19
    });

    it('handles free gifts (zero price)', () => {
      const result = service.calculateOrderFinancials(
        [{ unitSalePrice: '0', quantity: 1, unitCost: '6.00' }],
        0,
        0,
      );

      expect(result.productSalesCents).toBe(0);
      expect(result.productCostCents).toBe(600);
      expect(result.productProfitCents).toBe(-600);
    });
  });

  describe('allocateOrderProducts', () => {
    it('allocates delivery by unit and reconciles customer delivery charges', () => {
      const products = service.allocateOrderProducts(
        [
          {
            productId: 1,
            productName: 'Product A',
            quantity: 2,
            unitSalePrice: '15.00',
            unitCost: '8.00',
          },
          {
            productId: 2,
            productName: 'Product B',
            quantity: 1,
            unitSalePrice: '15.00',
            unitCost: '10.00',
          },
        ],
        400,
        500,
      );

      expect(
        products.map((product) => product.allocatedDeliveryCostCents),
      ).toEqual([267, 133]);
      expect(
        products.reduce(
          (total, product) => total + product.allocatedDeliveryChargedCents,
          0,
        ),
      ).toBe(500);
      expect(
        products.reduce(
          (total, product) => total + product.profitBeforeAdvertisingCents,
          0,
        ),
      ).toBe(2000);
    });

    it('gives the remainder cents to the first units in numeric product order regardless of sale price', () => {
      const items = [
        {
          productId: 10,
          productName: 'A',
          quantity: 1,
          unitSalePrice: 100,
          unitCost: 1,
        },
        {
          productId: 2,
          productName: 'B',
          quantity: 2,
          unitSalePrice: 0,
          unitCost: 3,
        },
      ];
      const products = service.allocateOrderProducts(items, 401, 100);
      expect(
        products.map((p) => [
          p.productId,
          p.allocatedDeliveryCostCents,
          p.allocatedDeliveryChargedCents,
        ]),
      ).toEqual([
        ['2', 268, 67],
        ['10', 133, 33],
      ]);
      expect(service.allocateOrderProducts(items.reverse(), 401, 100)).toEqual(
        products,
      );
    });

    it('aggregates duplicate product lines and handles zero product revenue', () => {
      const products = service.allocateOrderProducts(
        [
          {
            productId: 1,
            productName: 'Free item',
            quantity: 1,
            unitSalePrice: '0',
            unitCost: '2.00',
          },
          {
            productId: 1,
            productName: 'Free item',
            quantity: 2,
            unitSalePrice: '0.00',
            unitCost: '2.00',
          },
        ],
        101,
        0,
      );

      expect(products).toHaveLength(1);
      expect(products[0].quantity).toBe(3);
      expect(products[0].allocatedDeliveryCostCents).toBe(101);
      expect(products[0].profitBeforeAdvertisingCents).toBe(-701);
    });
  });

  describe('allocateAdvertisingSpend', () => {
    it('allocates equally across distinct products', () => {
      const { allocationByOrder, unallocatedCents } =
        service.allocateAdvertisingSpend(
          9000, // $90.00
          [
            { orderId: 1, productIds: ['p1', 'p2'] },
            { orderId: 2, productIds: ['p3'] },
            { orderId: 3, productIds: ['p1', 'p3'] },
          ],
        );

      // 3 distinct products: p1, p2, p3
      // Each gets $30 (3000 cents)
      // p1 appears in orders 1 and 3 -> each gets $15 (1500 cents)
      // p2 appears in order 1 -> gets $30 (3000 cents)
      // p3 appears in orders 2 and 3 -> each gets $15 (1500 cents)
      // Order 1: p1 share (1500) + p2 share (3000) = 4500
      // Order 2: p3 share (1500) = 1500
      // Order 3: p1 share (1500) + p3 share (1500) = 3000

      expect(allocationByOrder.get(1)).toBe(4500);
      expect(allocationByOrder.get(2)).toBe(1500);
      expect(allocationByOrder.get(3)).toBe(3000);
      expect(unallocatedCents).toBe(0);

      // Total allocated should equal total spend
      let total = 0;
      for (const v of allocationByOrder.values()) total += v;
      expect(total).toBe(9000);
    });

    it('returns unallocated when no orders', () => {
      const { allocationByOrder, unallocatedCents } =
        service.allocateAdvertisingSpend(9000, []);

      expect(allocationByOrder.size).toBe(0);
      expect(unallocatedCents).toBe(9000);
    });

    it('handles single product single order', () => {
      const { allocationByOrder, unallocatedCents } =
        service.allocateAdvertisingSpend(
          1000, // $10.00
          [{ orderId: 1, productIds: ['p1'] }],
        );

      expect(allocationByOrder.get(1)).toBe(1000);
      expect(unallocatedCents).toBe(0);
    });

    it('handles spend with no eligible orders (unallocated)', () => {
      const { allocationByOrder, unallocatedCents } =
        service.allocateAdvertisingSpend(
          5000, // $50.00
          [{ orderId: 1, productIds: [] }],
        );

      expect(allocationByOrder.size).toBe(0);
      expect(unallocatedCents).toBe(5000);
    });

    it('distributes remainder cents evenly', () => {
      // $10.01 across 3 products -> $3.34, $3.34, $3.33
      const { allocationByOrder, unallocatedCents } =
        service.allocateAdvertisingSpend(1001, [
          { orderId: 1, productIds: ['p1'] },
          { orderId: 2, productIds: ['p2'] },
          { orderId: 3, productIds: ['p3'] },
        ]);

      expect(allocationByOrder.get(1)).toBe(334);
      expect(allocationByOrder.get(2)).toBe(334);
      expect(allocationByOrder.get(3)).toBe(333);
      expect(unallocatedCents).toBe(0);

      let total = 0;
      for (const v of allocationByOrder.values()) total += v;
      expect(total).toBe(1001);
    });
  });

  describe('allocateEvenly', () => {
    it('distributes equally with remainder on first recipients', () => {
      expect(service.allocateEvenly(100, 3)).toEqual([34, 33, 33]);
      expect(service.allocateEvenly(100, 4)).toEqual([25, 25, 25, 25]);
      expect(service.allocateEvenly(10, 3)).toEqual([4, 3, 3]);
      expect(service.allocateEvenly(0, 3)).toEqual([0, 0, 0]);
      expect(service.allocateEvenly(100, 0)).toEqual([]);
    });
  });

  describe('calculateProductProfit', () => {
    it('calculates before-ads profit', () => {
      const result = service.calculateProductProfit(10000, 4000, 2000);
      expect(result.beforeAdsProfitCents).toBe(4000); // 100 - 40 - 20 = 40
    });
  });

  describe('calculateNetProfit', () => {
    it('calculates net profit after advertising', () => {
      expect(service.calculateNetProfit(4000, 1000)).toBe(3000);
      expect(service.calculateNetProfit(4000, 5000)).toBe(-1000);
    });
  });

  describe('calculateMargin', () => {
    it('calculates margin percentage', () => {
      expect(service.calculateMargin(2000, 10000)).toBe(20); // 20%
      expect(service.calculateMargin(0, 10000)).toBe(0);
      expect(service.calculateMargin(1000, 0)).toBe(0);
    });
  });
});
