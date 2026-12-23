export interface IndicatorParams {
  name: string;
  params: number[];
}

/** 拆分 "macd(12, 26, 9) rsi(14)"，括号内外的空格和逗号都可以有。 */
export function splitIndicators(text: string): string[] {
  return (text.match(/[^\s,()]+(?:\s*\([^)]*\))?/g) ?? []).map(item => item.replace(/\s+/g, ''));
}

/** 解析单个指标，例如 "macd(12,26,9)"。 */
export function parseIndicatorParams(indicator: string): IndicatorParams {
  const match = /^([a-zA-Z]+)(?:\(([^)]+)\))?$/.exec(indicator);
  if (!match) throw new Error(`无效的技术指标格式: ${indicator}`);
  const name = match[1].toLowerCase();
  const params = (match[2]?.split(',') ?? []).map(item => {
    const value = Number(item);
    if (item.trim() === '' || !Number.isFinite(value)) throw new Error(`技术指标${name}的参数必须是数字: ${item}`);
    return value;
  });
  return { name, params };
}
