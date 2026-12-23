import { calculateEMA } from './ma.js';

/**
 * Appel 的 MACD，柱值按国内行情软件的口径乘以 2：
 *   DIF = EMA(收盘, 快) − EMA(收盘, 慢)，DEA = EMA(DIF, 信号)，MACD = 2 × (DIF − DEA)
 * 三条序列逐日对齐，长度与输入相同。
 */
export function calculateMACD(prices: number[], fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  const slow = calculateEMA(prices, slowPeriod);
  const dif = calculateEMA(prices, fastPeriod).map((value, index) => value - slow[index]);
  const dea = calculateEMA(dif, signalPeriod);
  return { dif, dea, macd: dif.map((value, index) => 2 * (value - dea[index])) };
}
