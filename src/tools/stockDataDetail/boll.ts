import { calculateSMA } from './ma.js';
import { rolling } from './smoothing.js';

/** Bollinger 本人的定义：中轨为 N 日均线，上下轨为中轨 ± 倍数 × 总体标准差（除以 N，不是 N−1）。 */
export function calculateBOLL(prices: number[], period = 20, stdDev = 2) {
  const middle = calculateSMA(prices, period);
  const deviation = rolling(prices.length, period, (from, to) => (
    Math.sqrt(prices.slice(from, to).reduce((sum, price) => sum + (price - middle[to - 1]) ** 2, 0) / period)
  ));
  return {
    middle,
    upper: middle.map((value, index) => value + stdDev * deviation[index]),
    lower: middle.map((value, index) => value - stdDev * deviation[index]),
  };
}
