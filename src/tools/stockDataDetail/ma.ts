import { emaAlpha, recursiveAverage, rolling } from './smoothing.js';

/** 简单移动平均：最近 N 个收盘价的算术平均。 */
export function calculateSMA(prices: number[], period: number): number[] {
  return rolling(prices.length, period, (from, to) => prices.slice(from, to).reduce((sum, price) => sum + price, 0) / period);
}

/** 指数移动平均：α = 2/(N+1)，以第一个价格为初值（通达信、同花顺口径）。 */
export function calculateEMA(prices: number[], period: number): number[] {
  return recursiveAverage(prices, emaAlpha(period));
}
