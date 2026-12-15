import type { Order } from '../entities/order.entity.js';

export interface CollectionTotalDto {
  count: number;
  /** PostgreSQL SUM of numeric(10,2) in USD, null if any amount is unknown. */
  amount: string | null;
}

export interface OrdersResponseDto {
  data: Order[];
  dateBasis: 'createdAt';
  meta: { total: number; page: number; limit: number; totalPages: number };
  collections: {
    collected: CollectionTotalDto;
    uncollected: CollectionTotalDto;
  };
}
