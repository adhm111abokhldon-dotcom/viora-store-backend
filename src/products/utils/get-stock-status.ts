import { StockStatus } from '../enums/stock-status.enum.js';

const LOW_STOCK_THRESHOLD = 5;

export function getStockStatus(stockQuantity: number): StockStatus {
  if (stockQuantity === 0) {
    return StockStatus.OUT_OF_STOCK;
  }

  if (stockQuantity <= LOW_STOCK_THRESHOLD) {
    return StockStatus.LOW_STOCK;
  }

  return StockStatus.IN_STOCK;
}
