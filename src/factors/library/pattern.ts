import type { FactorDefinition, NativeFactor } from '../definition.js';
import type { Series } from '../kernels.js';
import { PATTERNS, type PatternBars, type PatternDefinition } from '../patterns.js';

const FIELDS = ['open', 'high', 'low', 'close'];
const read = ({ open, high, low, close }: Readonly<Record<string, Series>>): PatternBars => ({ open, high, low, close });

/** The value only says that the shape is there, or which colour the candle has. */
const UNDIRECTED = new Set([
  'CDLDOJI', 'CDLLONGLEGGEDDOJI', 'CDLRICKSHAWMAN', 'CDLDRAGONFLYDOJI', 'CDLTAKURI', 'CDLGRAVESTONEDOJI', 'CDLSHORTLINE', 'CDLSPINNINGTOP', 'CDLHIGHWAVE',
]);
/** One candle that is long, short or without a shadow turns up every few days and drowns the rest. */
const COMMON = new Set(['CDLLONGLINE', 'CDLSHORTLINE', 'CDLSPINNINGTOP', 'CDLHIGHWAVE', 'CDLCLOSINGMARUBOZU', 'CDLBELTHOLD', 'CDLLONGLEGGEDDOJI', 'CDLRICKSHAWMAN']);
const NOTABLE = PATTERNS.filter(({ talib }) => !COMMON.has(talib));

const single = (pattern: PatternDefinition): FactorDefinition => ({
  id: pattern.id,
  title: `${pattern.title}（K线形态）`,
  aliases: [...new Set([pattern.talib.toLowerCase(), ...pattern.aliases])],
  family: 'pattern',
  params: [],
  outputs: [{ key: 'value', label: pattern.title, unit: 'count' }],
  native: { fields: FIELDS, history: () => pattern.lookback, run: fields => ({ value: pattern.detect(read(fields)) }) },
  note: `${pattern.meaning}。0 表示没有，100 看涨，-100 看跌；与 TA-Lib 的 ${pattern.talib} 逐根一致`,
});

const names = ({ talib, title }: PatternDefinition, value: number) => (UNDIRECTED.has(talib) ? title : `${title}(${value > 0 ? '看涨' : '看跌'})`);

const summary: NativeFactor = {
  fields: FIELDS,
  history: () => Math.max(...NOTABLE.map(pattern => pattern.lookback)),
  run(fields) {
    const bars = read(fields);
    const net = new Float64Array(bars.close.length);
    for (const pattern of NOTABLE) if (!UNDIRECTED.has(pattern.talib)) pattern.detect(bars).forEach((value, index) => { net[index] += Math.sign(value); });
    return { value: net };
  },
};

/** The names of the patterns that end on each bar. */
export function patternNames(fields: Readonly<Record<string, Series>>): string[] {
  const bars = read(fields);
  const found = Array.from(bars.close, () => [] as string[]);
  for (const pattern of NOTABLE) pattern.detect(bars).forEach((value, index) => { if (value !== 0) found[index].push(names(pattern, value)); });
  return found.map(list => list.join('、'));
}

export const PATTERN: readonly FactorDefinition[] = [
  {
    id: 'patterns',
    title: 'K线形态识别',
    aliases: ['K线形态', '形态', '蜡烛图', 'candlestick', 'cdl'],
    family: 'pattern',
    params: [],
    outputs: [{ key: 'value', label: 'K线形态', unit: 'count' }],
    native: summary,
    text: patternNames,
    note: '列出当天走完的形态，规则与 TA-Lib 一致；只看形状不看趋势，看涨看跌是传统读法，没有证据表明能预测。写进公式时是看涨个数减看跌个数',
  },
  ...PATTERNS.map(single),
];
