import { recursiveAverage } from './smoothing.js';

/**
 * Wilder 的 RSI（New Concepts in Technical Trading Systems, 1978）：
 * 首个平均涨跌幅取前 N 个变动的算术平均，之后按 α = 1/N 平滑。
 * 区间内完全没有涨跌时取中性值 50。
 */
export function calculateRSI(prices: number[], period = 14): number[] {
  const points = prices.flatMap((price, index) => (Number.isFinite(price) ? [{ price, index }] : []));
  const changes = points.slice(1).map((point, index) => point.price - points[index].price);
  const result = prices.map(() => NaN);
  if (changes.length < period) return result;

  const average = (sign: number) => {
    const moves = changes.map(change => Math.max(sign * change, 0));
    const seed = moves.slice(0, period).reduce((sum, move) => sum + move, 0) / period;
    return [seed, ...recursiveAverage(moves.slice(period), 1 / period, seed)];
  };
  const [gains, losses] = [average(1), average(-1)];
  gains.forEach((gain, index) => {
    const total = gain + losses[index];
    result[points[period + index].index] = total === 0 ? 50 : (100 * gain) / total;
  });
  return result;
}
