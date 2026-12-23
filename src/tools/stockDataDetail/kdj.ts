import { recursiveAverage, rolling } from './smoothing.js';

/**
 * 国内行情软件的 KDJ，由 Lane 的随机指标演变而来：
 *   RSV = (收盘 − N 日最低) / (N 日最高 − N 日最低) × 100
 *   K = RSV 按 α = 1/k 平滑，D = K 按 α = 1/d 平滑，初值均为 50；J = 3K − 2D
 * N 日内价格完全没有波动时 RSV 没有定义，取中性值 50。
 */
export function calculateKDJ(highs: number[], lows: number[], closes: number[], period = 9, k = 3, d = 3) {
  const rsv = rolling(closes.length, period, (from, to) => {
    const highest = Math.max(...highs.slice(from, to));
    const lowest = Math.min(...lows.slice(from, to));
    return highest === lowest ? 50 : ((closes[to - 1] - lowest) / (highest - lowest)) * 100;
  });
  const kValues = recursiveAverage(rsv, 1 / k, 50);
  const dValues = recursiveAverage(kValues, 1 / d, 50);
  return { k: kValues, d: dValues, j: kValues.map((value, index) => 3 * value - 2 * dValues[index]) };
}
