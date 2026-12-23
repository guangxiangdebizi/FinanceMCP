import { calculateBOLL } from './boll.js';
import { calculateKDJ } from './kdj.js';
import { calculateSMA } from './ma.js';
import { calculateMACD } from './macd.js';
import { parseIndicatorParams, type IndicatorParams } from './paramParser.js';
import { calculateRSI } from './rsi.js';
import { barsToConverge, emaAlpha } from './smoothing.js';

/** Oldest first. */
export interface PriceSeries {
  readonly closes: number[];
  readonly highs: number[];
  readonly lows: number[];
}

type NamedSeries = readonly (readonly [header: string, values: number[]])[];

interface IndicatorDefinition {
  readonly usage: string;
  readonly parameters: number;
  /** Positions of parameters that may be fractional; all others count bars. */
  readonly fractional?: readonly number[];
  readonly check?: (params: readonly number[]) => boolean;
  /** Bars needed before the first bar the caller sees. */
  readonly warmup: (params: readonly number[]) => number;
  readonly compute: (series: PriceSeries, params: readonly number[]) => NamedSeries;
  /** In units of price, so the number of decimals follows the price level. */
  readonly priced?: { readonly decimals: number };
  readonly explain: string;
}

const DEFINITIONS: Readonly<Record<string, IndicatorDefinition>> = {
  macd: {
    usage: 'macd(快线,慢线,信号线)，如 macd(12,26,9)',
    parameters: 3,
    check: ([fast, slow]) => fast < slow,
    warmup: ([, slow, signal]) => barsToConverge(emaAlpha(slow)) + barsToConverge(emaAlpha(signal)),
    compute({ closes }, [fast, slow, signal]) {
      const { dif, dea, macd } = calculateMACD(closes, fast, slow, signal);
      return [['MACD_DIF', dif], ['MACD_DEA', dea], ['MACD', macd]];
    },
    priced: { decimals: 4 },
    explain: 'DIF(快线)、DEA(慢线)、MACD(柱状图)；柱值 = 2 × (DIF − DEA)，为国内软件口径，国外软件通常不乘 2',
  },
  rsi: {
    usage: 'rsi(周期)，如 rsi(14)',
    parameters: 1,
    warmup: ([period]) => period + barsToConverge(1 / period),
    compute: ({ closes }, [period]) => [['RSI', calculateRSI(closes, period)]],
    explain: '相对强弱指标（Wilder 平滑），范围0-100，>70超买，<30超卖',
  },
  kdj: {
    usage: 'kdj(周期,K平滑,D平滑)，如 kdj(9,3,3)',
    parameters: 3,
    warmup: ([period, k, d]) => period + barsToConverge(1 / k) + barsToConverge(1 / d),
    compute({ highs, lows, closes }, [period, smoothK, smoothD]) {
      const { k, d, j } = calculateKDJ(highs, lows, closes, period, smoothK, smoothD);
      return [['KDJ_K', k], ['KDJ_D', d], ['KDJ_J', j]];
    },
    explain: '随机指标，K线、D线、J线，>80超买，<20超卖；K、D 初值 50',
  },
  boll: {
    usage: 'boll(周期,标准差倍数)，如 boll(20,2)',
    parameters: 2,
    fractional: [1],
    warmup: ([period]) => period,
    compute({ closes }, [period, multiplier]) {
      const { upper, middle, lower } = calculateBOLL(closes, period, multiplier);
      return [['BOLL_UP', upper], ['BOLL_MID', middle], ['BOLL_LOW', lower]];
    },
    priced: { decimals: 2 },
    explain: '布林带，上轨、中轨、下轨（总体标准差，Bollinger 原始定义；部分软件用样本标准差，带宽略大）',
  },
  ma: {
    usage: 'ma(周期)，如 ma(5)',
    parameters: 1,
    warmup: ([period]) => period,
    compute: ({ closes }, [period]) => [[`MA${period}`, calculateSMA(closes, period)]],
    priced: { decimals: 2 },
    explain: '移动平均线，常用判断趋势方向',
  },
};

const MAX_PERIOD = 500;

function resolve(indicator: string): IndicatorParams & { definition: IndicatorDefinition } {
  const { name, params } = parseIndicatorParams(indicator);
  const definition = Object.hasOwn(DEFINITIONS, name) ? DEFINITIONS[name] : undefined;
  if (!definition) throw new Error(`不支持的技术指标: ${name}`);
  const valid = params.length === definition.parameters
    && params.every((value, index) => (definition.fractional?.includes(index)
      ? value > 0 && value <= 10
      : Number.isInteger(value) && value >= 1 && value <= MAX_PERIOD))
    && (definition.check?.(params) ?? true);
  if (!valid) throw new Error(`技术指标参数错误: ${indicator}，格式：${definition.usage}`);
  return { name, params, definition };
}

/** Bars of history the requested indicators need before the first bar shown. */
export function requiredBars(indicators: readonly string[]): number {
  return Math.max(0, ...indicators.map(resolve).map(({ definition, params }) => definition.warmup(params)));
}

/** Keeps at least four significant digits for assets priced far below 1. */
function decimalsFor(price: number, decimals: number): number {
  return price > 0 && price < 1 ? Math.max(decimals, Math.ceil(-Math.log10(price)) + 3) : decimals;
}

export interface IndicatorTable {
  readonly headers: readonly string[];
  /** Formatted cells for one row. Row 0 is the newest bar. */
  cells(row: number): string[];
  /** Markdown section that states the parameters and definitions used; empty without indicators. */
  readonly legend: string;
}

/** The only place where indicators are computed and formatted, whatever the data source or market. */
export function buildIndicators(series: PriceSeries, indicators: readonly string[]): IndicatorTable {
  const resolved = [...new Set(indicators)].map(resolve);
  const lastClose = series.closes.filter(Number.isFinite).at(-1) ?? NaN;
  const columns = resolved.flatMap(({ name, params, definition }) => {
    const repeated = resolved.filter(item => item.name === name).length > 1 && name !== 'ma';
    const decimals = definition.priced ? decimalsFor(lastClose, definition.priced.decimals) : 2;
    return definition.compute(series, params).map(([header, values]) => ({
      header: repeated ? `${header}(${params.join(',')})` : header, values, decimals,
    }));
  });
  return {
    headers: columns.map(column => column.header),
    cells: row => columns.map(({ values, decimals }) => {
      const value = values[values.length - 1 - row];
      return Number.isFinite(value) ? value.toFixed(decimals) : 'N/A';
    }),
    legend: resolved.length === 0 ? '' : `\n\n## 📊 技术指标说明\n${resolved
      .map(({ name, params, definition }) => `- **${name.toUpperCase()}(${params.join(',')})**: ${definition.explain}\n`).join('')}${
      series.closes.length < requiredBars(indicators) ? '- 历史K线不足（如新上市），指标尚未收敛，与其他软件可能有差异\n' : ''}`,
  };
}
