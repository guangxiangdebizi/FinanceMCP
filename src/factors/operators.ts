/**
 * Every function the factor language knows. `point` works value by value, `time` along one
 * instrument's own trading days, `cross` across all instruments of one date.
 */
import * as k from './kernels.js';
import type { Series } from './kernels.js';

interface Common {
  /** Canonical name first; the others are what TongDaXin, WorldQuant, Guotai Junan and Qlib call it. */
  readonly names: readonly string[];
  /** x series, x* one or more, n window in bars, a number, g grouping; "=v" gives a default, "?" is optional. */
  readonly args: readonly string[];
  readonly help: string;
}

export interface PointOperator extends Common {
  readonly scope: 'point';
  run(values: readonly number[]): number;
}

export interface TimeOperator extends Common {
  readonly scope: 'time';
  /** Bars needed before the first valid value, on top of what the arguments need. */
  history(numbers: readonly number[]): number;
  /** The level depends on where the data starts. */
  cumulative?(numbers: readonly number[]): boolean;
  run(series: readonly Series[], numbers: readonly number[]): Series;
  /** Same function with a window that changes from bar to bar. */
  dynamic?(x: Series, from: number, to: number): number;
}

export interface CrossOperator extends Common {
  readonly scope: 'cross';
  /** Receives only the finite values of one date. */
  run(values: Float64Array, numbers: readonly number[], groups?: readonly string[]): Float64Array;
}

export type Operator = PointOperator | TimeOperator | CrossOperator;

const point = (names: string, args: string, help: string, run: (...values: number[]) => number): PointOperator => ({
  names: names.split(' '), args: args.split(' '), help, scope: 'point', run: values => run(...values),
});

/** Any missing input makes the result missing; a comparison with NaN would otherwise say "false". */
const strict = (fn: (...values: number[]) => number) => (...values: number[]) => (values.some(Number.isNaN) ? NaN : fn(...values));

const time = (
  names: string, args: string, help: string,
  history: (...numbers: number[]) => number,
  run: (series: readonly Series[], ...numbers: number[]) => Series,
  extra: Partial<Pick<TimeOperator, 'cumulative' | 'dynamic'>> = {},
): TimeOperator => ({
  names: names.split(' '), args: args.split(' '), help, scope: 'time',
  history: numbers => history(...numbers), run: (series, numbers) => run(series, ...numbers), ...extra,
});

const cross = (names: string, args: string, help: string, run: CrossOperator['run']): CrossOperator => ({
  names: names.split(' '), args: args.split(' '), help, scope: 'cross', run,
});

const full = (n: number) => n - 1;
const none = () => 0;
const always = () => true;
/** TongDaXin writes a window of 0 for "since the first bar". */
const fromStart = ([n]: readonly number[]) => n === 0;

/**
 * Adjusted prices that are equal on paper differ in the last bits, and a typical price that did not move
 * would count as up or down. Real quotes never lie this close together.
 */
const EQUAL = 1e-9;
const NOISE = 1e-12;
const size = (a: number, b: number) => Math.max(Math.abs(a), Math.abs(b));
const same = (a: number, b: number) => Math.abs(a - b) <= EQUAL * size(a, b);
const minus = (a: number, b: number) => (Math.abs(a - b) <= NOISE * size(a, b) ? 0 : a - b);

const fold = (x: Series, from: number, to: number, start: number, step: (state: number, value: number) => number) => {
  let state = start;
  for (let i = from; i < to; i += 1) state = step(state, x[i]);
  return state;
};
const add = (state: number, value: number) => state + value;
const holds = (value: number) => value !== 0;

const POINT: readonly PointOperator[] = [
  point('+', 'x x', '加', (a, b) => a + b),
  point('-', 'x x', '减', minus),
  point('*', 'x x', '乘', (a, b) => a * b),
  point('/', 'x x', '除，分母为 0 时没有值', (a, b) => a / b),
  point('% mod', 'x x', '取余', (a, b) => a % b),
  point('^ pow power', 'x x', '乘方', (a, b) => a ** b),
  point('<', 'x x', '小于', strict((a, b) => Number(a < b && !same(a, b)))),
  point('<=', 'x x', '不大于', strict((a, b) => Number(a < b || same(a, b)))),
  point('>', 'x x', '大于', strict((a, b) => Number(a > b && !same(a, b)))),
  point('>=', 'x x', '不小于', strict((a, b) => Number(a > b || same(a, b)))),
  point('==', 'x x', '等于', strict((a, b) => Number(same(a, b)))),
  point('!=', 'x x', '不等于', strict((a, b) => Number(!same(a, b)))),
  point('&& and', 'x x*', '并且', strict((...values) => Number(values.every(holds)))),
  point('|| or', 'x x*', '或者', strict((...values) => Number(values.some(holds)))),
  point('not', 'x', '取反', strict(a => Number(a === 0))),
  point('negate neg', 'x', '相反数', a => -a),
  point('if iff ifelse where', 'x x x', '条件成立取第 2 个值，否则取第 3 个', (test, a, b) => (Number.isNaN(test) ? NaN : test !== 0 ? a : b)),
  point('ifnull nz fillna', 'x x', '没有值时用第 2 个值代替', (a, b) => (Number.isNaN(a) ? b : a)),
  point('safediv', 'x x x', '除法，分母为 0 时取第 3 个值', (a, b, c) => (b === 0 ? c : a / b)),
  point('abs', 'x', '绝对值', Math.abs),
  point('sign sgn', 'x', '正负号：1、0、-1', Math.sign),
  point('log ln', 'x', '自然对数', Math.log),
  point('log10', 'x', '常用对数', Math.log10),
  point('exp', 'x', 'e 的乘方', Math.exp),
  point('sqrt', 'x', '平方根', Math.sqrt),
  point('floor', 'x', '向下取整', Math.floor),
  point('ceil ceiling', 'x', '向上取整', Math.ceil),
  point('trunc intpart int', 'x', '去掉小数', Math.trunc),
  point('round', 'x', '四舍五入', Math.round),
  point('sin', 'x', '正弦', Math.sin),
  point('cos', 'x', '余弦', Math.cos),
  point('tan', 'x', '正切', Math.tan),
  point('asin', 'x', '反正弦', Math.asin),
  point('acos', 'x', '反余弦', Math.acos),
  point('atan', 'x', '反正切', Math.atan),
  point('sinh', 'x', '双曲正弦', Math.sinh),
  point('cosh', 'x', '双曲余弦', Math.cosh),
  point('tanh', 'x', '双曲正切', Math.tanh),
  point('signedpower signed_power', 'x x', '保留正负号的乘方', (a, b) => Math.sign(a) * Math.abs(a) ** b),
  point('max greater', 'x x*', '逐日取大；滚动最大值用 ts_max', Math.max),
  point('min less', 'x x*', '逐日取小；滚动最小值用 ts_min', Math.min),
  point('avg average', 'x x*', '逐日平均', (...values) => values.reduce(add, 0) / values.length),
  point('clip', 'x x x', '限制在下限和上限之间', strict((x, low, high) => Math.min(high, Math.max(low, x)))),
  point('between range', 'x x x', '是否在两个数之间', strict((x, a, b) => Number(x > Math.min(a, b) && x < Math.max(a, b)))),
];

const TIME: readonly TimeOperator[] = [
  time('delay ref shift lag', 'x n=1', 'n 日前的值', n => n, ([x], n) => k.delay(x, n), {
    dynamic: (x, _from, to) => x[to - 1],
  }),
  time('delta diff', 'x n=1', '与 n 日前之差', n => n, ([x], n) => {
    const before = k.delay(x, n);
    return x.map((value, index) => minus(value, before[index]));
  }),
  time('pct pct_change', 'x n=1', '比 n 日前变化多少，0.05 表示 5%', n => n, ([x], n) => {
    const before = k.delay(x, n);
    return x.map((value, index) => minus(value / before[index], 1));
  }),
  time('sum ts_sum', 'x n', 'n 日之和；n=0 从头累计', full,
    ([x], n) => (n === 0 ? k.accumulate(x, 0, add) : k.sum(x, n)),
    { cumulative: fromStart, dynamic: (x, from, to) => fold(x, from, to, 0, add) }),
  time('mean ma ts_mean', 'x n', 'n 日简单平均', full, ([x], n) => k.mean(x, n),
    { dynamic: (x, from, to) => fold(x, from, to, 0, add) / (to - from) }),
  time('std stddev ts_std ts_stddev', 'x n', 'n 日样本标准差（除以 n−1）', full, ([x], n) => k.deviation(x, n, 1)),
  time('stdp', 'x n', 'n 日总体标准差（除以 n）', full, ([x], n) => k.deviation(x, n, 0)),
  time('var ts_var', 'x n', 'n 日样本方差', full, ([x], n) => k.variance(x, n, 1)),
  time('varp', 'x n', 'n 日总体方差', full, ([x], n) => k.variance(x, n, 0)),
  time('skew ts_skew', 'x n', 'n 日样本偏度', full, ([x], n) => k.skewness(x, n)),
  time('kurt ts_kurt', 'x n', 'n 日样本超额峰度', full, ([x], n) => k.kurtosis(x, n)),
  time('median ts_median', 'x n', 'n 日中位数', full, ([x], n) => k.quantile(x, n, 0.5)),
  time('quantile ts_quantile', 'x n a', 'n 日分位数，第 3 个参数 0 到 1', full, ([x], n, q) => k.quantile(x, n, q)),
  time('ts_max tsmax hhv highest', 'x n', 'n 日最大值；n=0 从头算起', full,
    ([x], n) => (n === 0 ? k.accumulate(x, -Infinity, Math.max) : k.extreme(x, n, 1)),
    { cumulative: fromStart, dynamic: (x, from, to) => fold(x, from, to, -Infinity, Math.max) }),
  time('ts_min tsmin llv lowest', 'x n', 'n 日最小值；n=0 从头算起', full,
    ([x], n) => (n === 0 ? k.accumulate(x, Infinity, Math.min) : k.extreme(x, n, -1)),
    { cumulative: fromStart, dynamic: (x, from, to) => fold(x, from, to, Infinity, Math.min) }),
  // WorldQuant's own platform counts back from today, like TongDaXin and Guotai Junan. Counting from the oldest day turns the sign of the alphas.
  time('highday hhvbars ts_argmax ts_arg_max', 'x n', '最大值距今几天，今天是 0', full, ([x], n) => k.barsSinceExtreme(x, n, 1)),
  time('lowday llvbars ts_argmin ts_arg_min', 'x n', '最小值距今几天，今天是 0', full, ([x], n) => k.barsSinceExtreme(x, n, -1)),
  time('idxmax', 'x n', '最大值在窗口里的第几天，1 是最早一天，n 是今天（Qlib 口径）', full, ([x], n) => k.extremePosition(x, n, 1)),
  time('idxmin', 'x n', '最小值在窗口里的第几天，1 是最早一天，n 是今天（Qlib 口径）', full, ([x], n) => k.extremePosition(x, n, -1)),
  time('ts_rank tsrank', 'x n', '今天的值在 n 日里的百分位，0 到 1', full, ([x], n) => k.windowRank(x, n)),
  time('ts_below', 'x n', '之前 n 天里低于今天的天数占比，不含今天', n => n, ([x], n) => k.rolling([x], n + 1, (from, to) => {
    let below = 0;
    for (let i = from; i < to - 1; i += 1) if (x[i] < x[to - 1]) below += 1;
    return below / n;
  })),
  time('product prod ts_product', 'x n', 'n 日连乘', full, ([x], n) => k.product(x, n)),
  time('rescaled_range', 'x n', 'n 日重标极差（R/S）：累计离差的极差除以标准差', full, ([x], n) => k.rescaledRange(x, n)),
  time('corr correlation ts_corr', 'x x n', 'n 日相关系数，有一方没有变化时记 0', full, ([x, y], n) => k.correlation(x, y, n)),
  time('cov covariance ts_cov', 'x x n', 'n 日样本协方差', full, ([x, y], n) => k.covariance(x, y, n)),
  time('regbeta', 'x x n', '前者对后者回归的斜率', full, ([y, x], n) => k.regression(y, x, n, 'beta')),
  time('regresi', 'x x n', '前者对后者回归的残差', full, ([y, x], n) => k.regression(y, x, n, 'residual')),
  time('slope ts_slope', 'x n', 'n 日线性回归斜率', full, ([x], n) => k.trend(x, n, 'slope')),
  time('intercept', 'x n', 'n 日线性回归截距', full, ([x], n) => k.trend(x, n, 'intercept')),
  time('linreg linearreg', 'x n', 'n 日线性回归在今天的值', full, ([x], n) => k.trend(x, n, 'end')),
  time('forecast', 'x n', 'n 日线性回归外推到明天', full, ([x], n) => k.trend(x, n, 'next')),
  time('rsquare', 'x n', 'n 日线性回归的拟合优度', full, ([x], n) => k.trend(x, n, 'rsquare')),
  time('resi', 'x n', 'n 日线性回归在今天的残差', full, ([x], n) => k.trend(x, n, 'residual')),
  time('avedev avgdev mad', 'x n', 'n 日平均绝对偏差', full, ([x], n) => k.meanDeviation(x, n)),
  time('wma decay_linear decaylinear', 'x n', '线性加权平均，今天权重 n，最早一天权重 1', full, ([x], n) => k.weighted(x, n, age => n - age)),
  time('decay_exp', 'x n a', '指数加权平均，每早一天权重乘以第 3 个参数', full, ([x], n, factor) => k.weighted(x, n, age => factor ** age)),
  time('alma', 'x n a=0.85 a=6', '高斯加权平均，第 3 个参数是中心位置，第 4 个是陡峭程度', full, ([x], n, offset, sigma) => {
    const [center, width] = [offset * (n - 1), n / sigma];
    return k.weighted(x, n, age => Math.exp(-((n - 1 - age - center) ** 2) / (2 * width * width)));
  }),
  time('ema expma expmema', 'x n', '指数平均，α = 2/(n+1)', n => k.barsToConverge(k.emaAlpha(n)), ([x], n) => k.recursive(x, k.emaAlpha(n))),
  time('rma wilder smma', 'x n', 'Wilder 平均，α = 1/n，首值取前 n 个的平均', n => n + k.barsToConverge(1 / n), ([x], n) => k.wilder(x, n)),
  time('sma', 'x n a?', '三个参数时是通达信的 SMA(X,N,M)，α = M/N；两个参数时是简单平均',
    (n, m) => (Number.isNaN(m) ? n - 1 : k.barsToConverge(m / n)),
    ([x], n, m) => (Number.isNaN(m) ? k.mean(x, n) : k.recursive(x, m / n))),
  time('smooth', 'x n a', 'α = 1/n 的递推平均，从第 3 个参数开始', n => k.barsToConverge(1 / n), ([x], n, start) => k.recursive(x, 1 / n, start)),
  time('dma', 'x x', '动态平均，第 2 个参数是每天的 α', () => k.barsToConverge(0.05), ([x, alpha]) => k.recursive(x, alpha)),
  time('cumsum', 'x', '从头累计', none, ([x]) => k.accumulate(x, 0, add), { cumulative: always }),
  time('cumprod', 'x', '从头连乘', none, ([x]) => k.accumulate(x, 1, (state, value) => state * value), { cumulative: always }),
  time('cummax', 'x', '历史最高', none, ([x]) => k.accumulate(x, -Infinity, Math.max), { cumulative: always }),
  time('cummin', 'x', '历史最低', none, ([x]) => k.accumulate(x, Infinity, Math.min), { cumulative: always }),
  time('count', 'x n', 'n 日内条件成立的天数；n=0 从头算起', full,
    ([x], n) => {
      const hits = x.map(value => (Number.isNaN(value) ? NaN : Number(holds(value))));
      return n === 0 ? k.accumulate(hits, 0, add) : k.sum(hits, n);
    },
    { cumulative: fromStart, dynamic: (x, from, to) => fold(x, from, to, 0, (state, value) => state + Number(holds(value))) }),
  time('every all', 'x n', 'n 日内是否每天都成立', full, ([x], n) => k.rolling([x], n, (from, to) => Number(x.subarray(from, to).every(holds)))),
  time('exist any', 'x n', 'n 日内是否成立过', full, ([x], n) => k.rolling([x], n, (from, to) => Number(x.subarray(from, to).some(holds)))),
  time('barslast barssince', 'x', '距离上一次成立几天', () => 250, ([x]) => k.barsSince(x)),
  time('barslastcount streak', 'x', '连续成立几天', () => 60, ([x]) => k.streak(x)),
  time('valuewhen', 'x x', '条件上一次成立时第 2 个参数的值', () => 250, ([condition, x]) => k.valueWhen(condition, x)),
  time('filter', 'x n', '成立后忽略接下来 n 天的信号', n => 4 * n, ([x], n) => k.filter(x, n)),
  time('cross crossup', 'x x', '前者今天上穿后者', () => 1, ([a, b]) => crossing(a, b)),
  time('crossdown', 'x x', '前者今天下穿后者', () => 1, ([a, b]) => crossing(b, a)),
  time('longcross', 'x x n', '前者连续 n 天低于后者后今天上穿', n => n, ([a, b], n) => {
    const below = k.delay(k.rolling([a, b], n, (from, to) => {
      for (let i = from; i < to; i += 1) if (a[i] >= b[i]) return 0;
      return 1;
    }), 1);
    return a.map((value, index) => (Number.isNaN(below[index]) || Number.isNaN(value - b[index]) ? NaN : Number(below[index] === 1 && value > b[index])));
  }),
];

function crossing(a: Series, b: Series): Series {
  return a.map((value, index) => {
    const [now, before] = [minus(value, b[index]), index === 0 ? NaN : minus(a[index - 1], b[index - 1])];
    return Number.isNaN(now) || Number.isNaN(before) ? NaN : Number(now > 0 && before <= 0);
  });
}

/** Percentile rank in (0, 1]; ties share the average rank. */
export function percentileRanks(values: Float64Array): Float64Array {
  const order = Uint32Array.from(values, (_, index) => index).sort((a, b) => values[a] - values[b]);
  const ranks = new Float64Array(values.length);
  for (let start = 0; start < order.length;) {
    let end = start + 1;
    while (end < order.length && k.ties(values[order[end]], values[order[start]])) end += 1;
    for (let i = start; i < end; i += 1) ranks[order[i]] = (start + end + 1) / 2 / values.length;
    start = end;
  }
  return ranks;
}

const total = (values: Float64Array) => values.reduce(add, 0);

/** `smallest` is the size below which a group says more about its members than about the industry. */
function demean(values: Float64Array, groups: readonly string[], smallest = 1): Float64Array {
  const sums = new Map<string, { sum: number; count: number }>();
  values.forEach((value, index) => {
    const entry = sums.get(groups[index]) ?? { sum: 0, count: 0 };
    sums.set(groups[index], { sum: entry.sum + value, count: entry.count + 1 });
  });
  return values.map((value, index) => {
    const { sum, count } = sums.get(groups[index])!;
    return count < smallest ? NaN : value - sum / count;
  });
}

function winsorize(values: Float64Array, share: number): Float64Array {
  const at = (q: number) => k.quantile(values, values.length, q).at(-1)!;
  const [low, high] = [at(share), at(1 - share)];
  return values.map(value => Math.min(high, Math.max(low, value)));
}

const CROSS: readonly CrossOperator[] = [
  cross('rank cs_rank', 'x', '当天在股票池里的百分位，0 到 1，越大排名越高', percentileRanks),
  cross('scale', 'x a=1', '当天按绝对值之和缩放到 a', (values, [size]) => {
    const gross = total(values.map(Math.abs));
    return values.map(value => (value * size) / gross);
  }),
  cross('zscore cs_zscore', 'x', '当天标准分：减均值，除以样本标准差', values => {
    const average = total(values) / values.length;
    const spread = Math.sqrt(total(values.map(value => (value - average) ** 2)) / (values.length - 1));
    return values.map(value => (value - average) / spread);
  }),
  cross('demean cs_demean', 'x', '当天减去股票池均值', values => demean(values, Array.from(values, () => ''))),
  cross('indneutralize ind_neutralize group_neutralize', 'x g', '当天减去同行业均值，同行业不足 5 只时没有值', (values, _numbers, groups) => demean(values, groups!, 5)),
  cross('winsorize', 'x a=0.01', '当天把两端极值压到分位数', (values, [share]) => winsorize(values, share)),
  cross('cs_max', 'x', '当天股票池里的最大值', values => values.fill(values.reduce((a, b) => Math.max(a, b)))),
  cross('cs_min', 'x', '当天股票池里的最小值', values => values.fill(values.reduce((a, b) => Math.min(a, b)))),
];

export const OPERATORS: readonly Operator[] = [...POINT, ...TIME, ...CROSS];

/** Functions of charting software that read later bars. A near match such as REF for REFX would turn them into something else. */
const FUTURE = new Set(['refx', 'refxv', 'zig', 'ziga', 'peak', 'peakbars', 'peaka', 'trough', 'troughbars', 'trougha', 'backset', 'xma', 'flatzig', 'flatziga']);

export const readsFuture = (name: string) => FUTURE.has(name);

const byName = new Map(OPERATORS.flatMap(operator => operator.names.map(name => [name, operator] as const)));

export function findOperator(name: string): Operator | undefined {
  return byName.get(name);
}

/** Names a person can type, for suggestions and the function list. */
export const OPERATOR_NAMES: readonly string[] = [...byName.keys()].filter(name => /^[a-z]/.test(name));
