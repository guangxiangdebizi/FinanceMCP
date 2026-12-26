/**
 * The 61 candlestick patterns of TA-Lib 0.8.4 (https://ta-lib.org, BSD licence), equal to its output on every bar.
 *
 * Each pattern is one rule over its candles, oldest first. Words such as "long", "doji" or "near" are limits
 * drawn from the candles just before, with TA-Lib's default settings. TA-Lib checks shapes and never the trend:
 * a hammer is reported wherever one appears, so `meaning` names the trend its classic reading assumes.
 */

/** Oldest first; NaN marks a missing price. */
export interface PatternBars {
  readonly open: Float64Array;
  readonly high: Float64Array;
  readonly low: Float64Array;
  readonly close: Float64Array;
}

export interface PatternDefinition {
  readonly id: string;
  /** Name of the TA-Lib function. */
  readonly talib: string;
  readonly title: string;
  /** Other Chinese names and the English name. */
  readonly aliases: readonly string[];
  /** The classic reading in one short sentence. */
  readonly meaning: string;
  /** Candles in the pattern. */
  readonly bars: number;
  /** Bars needed before the first bar that can be judged (TA-Lib lookback). */
  readonly lookback: number;
  /**
   * TA-Lib values: 0 none, 100 bullish, -100 bearish, 80/-80 the weaker form of an engulfing or harami whose
   * bodies share an end, 200/-200 a confirmed hikkake. `meaning` says where the sign carries no direction.
   * Bars that cannot be judged are 0.
   */
  detect(bars: PatternBars): Float64Array;
}

interface Setting {
  /** What is averaged: open to close, high to low, or both shadows added up. */
  readonly of: 'body' | 'range' | 'shadows';
  /** Candles averaged, all of them before the one judged; 0 stands for that candle itself. */
  readonly period: number;
  readonly factor: number;
}

/** TA-Lib's default candle settings, complete. No pattern uses bodyVeryLong. */
const SETTINGS = {
  bodyLong: { of: 'body', period: 10, factor: 1 },
  bodyVeryLong: { of: 'body', period: 10, factor: 3 },
  bodyShort: { of: 'body', period: 10, factor: 1 },
  bodyDoji: { of: 'range', period: 10, factor: 0.1 },
  shadowLong: { of: 'body', period: 0, factor: 1 },
  shadowVeryLong: { of: 'body', period: 0, factor: 2 },
  shadowShort: { of: 'shadows', period: 10, factor: 1 },
  shadowVeryShort: { of: 'range', period: 10, factor: 0.1 },
  near: { of: 'range', period: 5, factor: 0.2 },
  far: { of: 'range', period: 5, factor: 0.6 },
  equal: { of: 'range', period: 5, factor: 0.05 },
} as const satisfies Record<string, Setting>;

type SettingName = keyof typeof SETTINGS;

/** A stretch of complete bars and the size of each of its candles. */
interface Series extends PatternBars {
  readonly body: Float64Array;
  readonly range: Float64Array;
  readonly shadows: Float64Array;
}

function measure(bars: PatternBars, from: number, to: number): Series {
  const [open, high, low, close] = [bars.open, bars.high, bars.low, bars.close].map(prices => prices.subarray(from, to));
  const body = new Float64Array(to - from);
  const range = new Float64Array(to - from);
  const shadows = new Float64Array(to - from);
  for (let index = 0; index < close.length; index++) {
    const top = Math.max(open[index], close[index]);
    const bottom = Math.min(open[index], close[index]);
    body[index] = top - bottom;
    range[index] = high[index] - low[index];
    // Added up shadow by shadow: range minus body would differ from TA-Lib in the last bits.
    shadows[index] = (high[index] - top) + (bottom - low[index]);
  }
  return { open, high, low, close, body, range, shadows };
}

/**
 * The limit a setting draws for every candle from `first` on. TA-Lib keeps a running total for each candle of a
 * pattern, added up once for the first bar it judges and then moved along by "new minus old". The same steps are
 * taken here: after a candle many times larger than the others such a total keeps a rounding error for good, and a
 * fresh sum per bar, which has none, can answer differently where a size equals the average.
 */
function limitsOf(series: Series, { of, period, factor }: Setting, first: number): Float64Array {
  const sizes = series[of];
  const limits = new Float64Array(sizes.length);
  const sides = of === 'shadows' ? 2 : 1;
  let total = 0;
  for (let index = first - period; index < first; index++) total += sizes[index];
  for (let index = first; index < sizes.length; index++) {
    limits[index] = factor * (period === 0 ? sizes[index] : total / period) / sides;
    total += sizes[index] - sizes[index - period];
  }
  return limits;
}

/** One candle of a pattern. It moves along the series while the bars are judged one after another. */
class Candle {
  private readonly limits: Partial<Record<SettingName, Float64Array>> = {};
  private index: number;

  /** `first` is the candle's position when the first bar is judged. */
  constructor(private readonly series: Series, private readonly first: number) {
    this.index = first;
  }

  advance(): void {
    this.index += 1;
  }

  get open(): number { return this.series.open[this.index]; }
  get high(): number { return this.series.high[this.index]; }
  get low(): number { return this.series.low[this.index]; }
  get close(): number { return this.series.close[this.index]; }

  /** The body: its ends, size and color. An unchanged candle counts as white. */
  get top(): number { return Math.max(this.open, this.close); }
  get bottom(): number { return Math.min(this.open, this.close); }
  get body(): number { return this.series.body[this.index]; }
  get white(): boolean { return this.close >= this.open; }
  get black(): boolean { return !this.white; }
  get color(): 1 | -1 { return this.white ? 1 : -1; }

  get upperShadow(): number { return this.high - this.top; }
  get lowerShadow(): number { return this.bottom - this.low; }

  /** Limits at this candle. "Short" is not always strict in TA-Lib, so rules compare with shortBody themselves. */
  get shortBody(): number { return this.limit('bodyShort'); }
  get dojiBody(): number { return this.limit('bodyDoji'); }
  get shortShadow(): number { return this.limit('shadowShort'); }
  get veryShortShadow(): number { return this.limit('shadowVeryShort'); }
  get longShadow(): number { return this.limit('shadowLong'); }
  get veryLongShadow(): number { return this.limit('shadowVeryLong'); }
  get near(): number { return this.limit('near'); }
  get far(): number { return this.limit('far'); }
  get equal(): number { return this.limit('equal'); }

  get isLong(): boolean { return this.body > this.limit('bodyLong'); }
  get isDoji(): boolean { return this.body <= this.dojiBody; }
  get noUpperShadow(): boolean { return this.upperShadow < this.veryShortShadow; }
  get noLowerShadow(): boolean { return this.lowerShadow < this.veryShortShadow; }
  get isMarubozu(): boolean { return this.isLong && this.noUpperShadow && this.noLowerShadow; }

  /** A gap between the bodies; the shadows may still overlap. */
  isAbove(other: Candle): boolean { return this.bottom > other.top; }
  isBelow(other: Candle): boolean { return this.top < other.bottom; }

  /** Whether a price lies strictly inside the body. */
  spans(price: number): boolean { return price > this.bottom && price < this.top; }

  private limit(name: SettingName): number {
    const limits = this.limits[name] ??= limitsOf(this.series, SETTINGS[name], this.first);
    return limits[this.index];
  }
}

/** Reads the candles, oldest first, and returns TA-Lib's value for the newest one. */
type Rule = (...candles: Candle[]) => number;

interface Recipe extends Omit<PatternDefinition, 'id' | 'detect'> {
  readonly rule: Rule;
  /** Candles before the pattern that the rule reads as well. */
  readonly context?: number;
  /** The rule describes a hikkake, which later bars can confirm. */
  readonly confirmable?: boolean;
}

/** Closes that may confirm a hikkake: those of the next three bars. */
const CONFIRMATION_BARS = 3;

/**
 * Adds the second signal of a hikkake: twice the value, once, when a close leaves the last inside candle on the
 * expected side. A new hikkake replaces one that is still waiting.
 */
function confirming(rule: Rule): Rule {
  let waiting = { value: 0, high: 0, low: 0, bars: 0 };
  return (...candles) => {
    const inside = candles[candles.length - 2];
    const { close } = candles[candles.length - 1];
    const value = rule(...candles);
    if (value !== 0) {
      waiting = { value, high: inside.high, low: inside.low, bars: CONFIRMATION_BARS };
      return value;
    }
    if (waiting.bars === 0) return 0;
    const confirmed = waiting.value > 0 ? close > waiting.high : close < waiting.low;
    waiting.bars = confirmed ? 0 : waiting.bars - 1;
    return confirmed ? 2 * waiting.value : 0;
  };
}

/**
 * Stretches without a missing price, as [from, to). Each one is judged like a series of its own; in TA-Lib a single
 * NaN gets into the running totals and silences most patterns for the rest of the series.
 */
function completeRuns({ open, high, low, close }: PatternBars): [from: number, to: number][] {
  const runs: [number, number][] = [];
  let from = 0;
  for (let index = 0; index <= close.length; index++) {
    if (Number.isFinite(open[index] + high[index] + low[index] + close[index])) continue;
    if (index > from) runs.push([from, index]);
    from = index + 1;
  }
  return runs;
}

function detect({ rule, bars, context = 0, lookback, confirmable = false }: Recipe, prices: PatternBars): Float64Array {
  const values = new Float64Array(prices.close.length);
  // A hikkake just before the first bar reported can still be confirmed on it.
  const start = confirmable ? lookback - CONFIRMATION_BARS : lookback;
  const reach = context + bars;
  for (const [from, to] of completeRuns(prices)) {
    const series = measure(prices, from, to);
    const candles = Array.from({ length: reach }, (_, position) => new Candle(series, start - reach + 1 + position));
    const judge = confirmable ? confirming(rule) : rule;
    for (let bar = from + start; bar < to; bar++) {
      const value = judge(...candles);
      if (value !== 0 && bar >= from + lookback) values[bar] = value;
      for (const candle of candles) candle.advance();
    }
  }
  return values;
}

const signed = (direction: number, found: boolean) => (found ? direction * 100 : 0);
const bullish = (found: boolean) => signed(1, found);
const bearish = (found: boolean) => signed(-1, found);
/** 100 for shapes without a direction of their own. */
const present = bullish;

const within = (price: number, target: number, tolerance: number) => price >= target - tolerance && price <= target + tolerance;

const FIXED_POINT = 2 ** 200;

/**
 * a × b + c rounded once, like the fma() of C that TA-Lib uses. Plain arithmetic rounds the product first and can
 * end up on the other side of a close that lies exactly on the line. Doubles down to 1e-44 are whole multiples of
 * 2 ** -200, so the BigInt result is exact and Number() does the only rounding.
 */
function fma(a: number, b: number, c: number): number {
  const exact = (value: number) => BigInt(Math.trunc(value * FIXED_POINT));
  return Number(exact(a) * exact(b) + exact(c) * BigInt(FIXED_POINT)) / FIXED_POINT / FIXED_POINT;
}

/** A long body that opens at the end of its range. */
function isBeltHold(candle: Candle): boolean {
  return candle.isLong && (candle.white ? candle.noLowerShadow : candle.noUpperShadow);
}

const SINGLE_CANDLES: readonly Recipe[] = [
  {
    talib: 'CDLDOJI', title: '十字星', aliases: ['十字线', 'doji'], bars: 1, lookback: 10,
    meaning: '开盘与收盘几乎相同，多空僵持；100 只表示出现，没有方向',
    rule: candle => present(candle.isDoji),
  },
  {
    talib: 'CDLLONGLEGGEDDOJI', title: '长腿十字线', aliases: ['长脚十字线', '长十字线', 'long-legged doji'], bars: 1, lookback: 10,
    meaning: '影线很长的十字星，多空分歧大；100 只表示出现，没有方向',
    rule: candle => present(candle.isDoji
      && (candle.lowerShadow > candle.longShadow || candle.upperShadow > candle.longShadow)),
  },
  {
    talib: 'CDLRICKSHAWMAN', title: '黄包车夫', aliases: ['rickshaw man'], bars: 1, lookback: 10,
    meaning: '实体居中、上下影线都长的十字星，多空分歧大；100 只表示出现，没有方向',
    rule: candle => {
      const middle = candle.low + (candle.high - candle.low) / 2;
      return present(candle.isDoji && candle.lowerShadow > candle.longShadow && candle.upperShadow > candle.longShadow
        && candle.bottom <= middle + candle.near && candle.top >= middle - candle.near);
    },
  },
  {
    talib: 'CDLDRAGONFLYDOJI', title: '蜻蜓十字线', aliases: ['蜻蜓线', 'T字线', 'dragonfly doji'], bars: 1, lookback: 10,
    meaning: '只有下影线的十字星，下跌后出现偏看涨反转；100 只表示出现，方向要看此前趋势',
    rule: candle => present(candle.isDoji && candle.noUpperShadow && candle.lowerShadow > candle.veryShortShadow),
  },
  {
    talib: 'CDLTAKURI', title: '探水竿', aliases: ['takuri'], bars: 1, lookback: 10,
    meaning: '下影线特别长的蜻蜓十字线，下跌后出现偏看涨反转；100 只表示出现，方向要看此前趋势',
    rule: candle => present(candle.isDoji && candle.noUpperShadow && candle.lowerShadow > candle.veryLongShadow),
  },
  {
    talib: 'CDLGRAVESTONEDOJI', title: '墓碑十字线', aliases: ['墓碑线', '倒T字线', 'gravestone doji'], bars: 1, lookback: 10,
    meaning: '只有上影线的十字星，上涨后出现偏看跌反转；100 只表示出现，方向要看此前趋势',
    rule: candle => present(candle.isDoji && candle.noLowerShadow && candle.upperShadow > candle.veryShortShadow),
  },
  {
    talib: 'CDLHAMMER', title: '锤子线', aliases: ['锤头线', 'hammer'], bars: 1, context: 1, lookback: 11,
    meaning: '下跌后出现，偏看涨反转',
    rule: (previous, candle) => bullish(candle.body < candle.shortBody
      && candle.lowerShadow > candle.longShadow && candle.noUpperShadow
      && candle.bottom <= previous.low + previous.near),
  },
  {
    talib: 'CDLHANGINGMAN', title: '上吊线', aliases: ['吊颈线', 'hanging man'], bars: 1, context: 1, lookback: 11,
    meaning: '上涨后出现，偏看跌反转',
    rule: (previous, candle) => bearish(candle.body < candle.shortBody
      && candle.lowerShadow > candle.longShadow && candle.noUpperShadow
      && candle.bottom >= previous.high - previous.near),
  },
  {
    talib: 'CDLINVERTEDHAMMER', title: '倒锤子线', aliases: ['倒锤头线', 'inverted hammer'], bars: 1, context: 1, lookback: 11,
    meaning: '下跌后跳空低开出现，偏看涨反转',
    rule: (previous, candle) => bullish(candle.isBelow(previous) && candle.body < candle.shortBody
      && candle.upperShadow > candle.longShadow && candle.noLowerShadow),
  },
  {
    talib: 'CDLSHOOTINGSTAR', title: '射击之星', aliases: ['流星线', '扫帚星', 'shooting star'], bars: 1, context: 1, lookback: 11,
    meaning: '上涨后跳空高开出现，偏看跌反转',
    rule: (previous, candle) => bearish(candle.isAbove(previous) && candle.body < candle.shortBody
      && candle.upperShadow > candle.longShadow && candle.noLowerShadow),
  },
  {
    talib: 'CDLMARUBOZU', title: '光头光脚线', aliases: ['缺影线', 'marubozu'], bars: 1, lookback: 10,
    meaning: '几乎没有影线的长实体，单边力量强：阳线偏看涨，阴线偏看跌',
    rule: candle => signed(candle.color, candle.isMarubozu),
  },
  {
    talib: 'CDLCLOSINGMARUBOZU', title: '收盘缺影线', aliases: ['光头阳线', '光脚阴线', 'closing marubozu'], bars: 1, lookback: 10,
    meaning: '收盘就在当日最高或最低的长实体：阳线偏看涨，阴线偏看跌',
    rule: candle => signed(candle.color, candle.isLong && (candle.white ? candle.noUpperShadow : candle.noLowerShadow)),
  },
  {
    talib: 'CDLBELTHOLD', title: '捉腰带线', aliases: ['光脚阳线', '光头阴线', 'belt hold'], bars: 1, lookback: 10,
    meaning: '开盘就是当日最低或最高的长实体：下跌后的阳线偏看涨，上涨后的阴线偏看跌',
    rule: candle => signed(candle.color, isBeltHold(candle)),
  },
  {
    talib: 'CDLLONGLINE', title: '长蜡烛', aliases: ['大阳线', '大阴线', 'long line candle'], bars: 1, lookback: 10,
    meaning: '实体长、影线短，单边力量强：阳线偏看涨，阴线偏看跌',
    rule: candle => signed(candle.color, candle.isLong
      && candle.upperShadow < candle.shortShadow && candle.lowerShadow < candle.shortShadow),
  },
  {
    talib: 'CDLSHORTLINE', title: '短蜡烛', aliases: ['小阳线', '小阴线', 'short line candle'], bars: 1, lookback: 10,
    meaning: '实体和影线都短，波动收敛；正负只表示阳线或阴线，没有方向',
    rule: candle => signed(candle.color, candle.body < candle.shortBody
      && candle.upperShadow < candle.shortShadow && candle.lowerShadow < candle.shortShadow),
  },
  {
    talib: 'CDLSPINNINGTOP', title: '纺锤线', aliases: ['陀螺线', 'spinning top'], bars: 1, lookback: 10,
    meaning: '实体小、上下影线更长，多空拉锯；正负只表示阳线或阴线，没有方向',
    rule: candle => signed(candle.color, candle.body < candle.shortBody
      && candle.upperShadow > candle.body && candle.lowerShadow > candle.body),
  },
  {
    talib: 'CDLHIGHWAVE', title: '风高浪大线', aliases: ['螺旋桨', 'high wave'], bars: 1, lookback: 10,
    meaning: '实体小、上下影线都很长，分歧剧烈；正负只表示阳线或阴线，没有方向',
    rule: candle => signed(candle.color, candle.body < candle.shortBody
      && candle.upperShadow > candle.veryLongShadow && candle.lowerShadow > candle.veryLongShadow),
  },
];

/** 100 when one body lies strictly inside the other, 80 when they share an end, 0 when it sticks out. */
function containment(inner: Candle, outer: Candle): number {
  if (inner.top > outer.top || inner.bottom < outer.bottom) return 0;
  return inner.top < outer.top && inner.bottom > outer.bottom ? 100 : 80;
}

/** Two opposite marubozu with a gap between their full ranges. */
function isKicking(first: Candle, second: Candle): boolean {
  return first.color !== second.color && first.isMarubozu && second.isMarubozu
    && (first.black ? second.low > first.high : second.high < first.low);
}

/** A long black candle, then a white one that opens below its low. The close tells the four patterns apart. */
function reboundsFromBelow(first: Candle, second: Candle): boolean {
  return first.black && first.isLong && second.white && second.open < first.low;
}

/** Share of the first body that the close of a dark cloud must take back. */
const DARK_CLOUD_PENETRATION = 0.5;

const TWO_CANDLES: readonly Recipe[] = [
  {
    talib: 'CDLENGULFING', title: '吞没形态', aliases: ['吞噬形态', '阳包阴', '阴包阳', '穿头破脚', 'engulfing'], bars: 2, lookback: 2,
    meaning: '后一根实体包住前一根反向实体：下跌后的阳包阴偏看涨，上涨后的阴包阳偏看跌；±80 表示有一端持平',
    rule: (first, second) => (
      first.color !== second.color && (first.top !== second.top || first.bottom !== second.bottom)
        ? second.color * containment(first, second) : 0),
  },
  {
    talib: 'CDLHARAMI', title: '孕线', aliases: ['母子线', '身怀六甲', 'harami'], bars: 2, lookback: 11,
    meaning: '小实体落在前一根长实体内：长阴后偏看涨反转，长阳后偏看跌反转；±80 表示有一端持平',
    rule: (first, second) => (
      first.isLong && second.body <= second.shortBody ? -first.color * containment(second, first) : 0),
  },
  {
    talib: 'CDLHARAMICROSS', title: '十字孕线', aliases: ['harami cross'], bars: 2, lookback: 11,
    meaning: '十字星落在前一根长实体内，比孕线更强：长阴后偏看涨反转，长阳后偏看跌反转；±80 表示有一端持平',
    rule: (first, second) => (first.isLong && second.isDoji ? -first.color * containment(second, first) : 0),
  },
  {
    talib: 'CDLHOMINGPIGEON', title: '家鸽', aliases: ['homing pigeon'], bars: 2, lookback: 11,
    meaning: '下跌后小阴线落在前一根长阴线内，偏看涨反转',
    rule: (first, second) => bullish(first.black && first.isLong && second.black && second.body <= second.shortBody
      && second.open < first.open && second.close > first.close),
  },
  {
    talib: 'CDLDOJISTAR', title: '跳空十字星', aliases: ['十字星线', 'doji star'], bars: 2, lookback: 11,
    meaning: '长实体后跳空出现十字星，趋势可能反转：长阴后偏看涨，长阳后偏看跌',
    rule: (first, second) => signed(-first.color, first.isLong && second.isDoji
      && (first.white ? second.isAbove(first) : second.isBelow(first))),
  },
  {
    talib: 'CDLDARKCLOUDCOVER', title: '乌云盖顶', aliases: ['乌云压顶', 'dark cloud cover'], bars: 2, lookback: 11,
    meaning: '上涨后高开低走，收进前一根阳线实体的下半部，偏看跌反转',
    rule: (first, second) => bearish(first.white && first.isLong && second.black && second.open > first.high
      && second.close > first.open && second.close < first.close - first.body * DARK_CLOUD_PENETRATION),
  },
  {
    // Halving a body is exact, so the midpoint needs no fma().
    talib: 'CDLPIERCING', title: '刺透形态', aliases: ['曙光初现', '斩回线', 'piercing pattern'], bars: 2, lookback: 11,
    meaning: '下跌后低开高走，收进前一根阴线实体的上半部，偏看涨反转',
    rule: (first, second) => bullish(reboundsFromBelow(first, second) && second.isLong
      && second.close < first.open && second.close > first.close + first.body * 0.5),
  },
  {
    talib: 'CDLTHRUSTING', title: '插入线', aliases: ['插入形态', 'thrusting pattern'], bars: 2, lookback: 11,
    meaning: '下跌中低开的阳线没能收过前一根阴线实体的一半，偏看跌延续',
    rule: (first, second) => bearish(reboundsFromBelow(first, second)
      && second.close > first.close + first.equal && second.close <= first.close + first.body * 0.5),
  },
  {
    talib: 'CDLINNECK', title: '颈内线', aliases: ['切入线', 'in-neck pattern'], bars: 2, lookback: 11,
    meaning: '下跌中低开的阳线只收回到前一根阴线的收盘价附近，偏看跌延续',
    rule: (first, second) => bearish(reboundsFromBelow(first, second)
      && second.close >= first.close && second.close <= first.close + first.equal),
  },
  {
    talib: 'CDLONNECK', title: '颈上线', aliases: ['待入线', 'on-neck pattern'], bars: 2, lookback: 11,
    meaning: '下跌中低开的阳线只收回到前一根阴线的最低价附近，偏看跌延续',
    rule: (first, second) => bearish(reboundsFromBelow(first, second) && within(second.close, first.low, first.equal)),
  },
  {
    talib: 'CDLCOUNTERATTACK', title: '反击线', aliases: ['约会线', '好友反攻', '淡友反攻', 'counterattack', 'meeting lines'], bars: 2, lookback: 11,
    meaning: '两根反向长实体收在同一价位，偏反转：长阴后的阳线看涨，长阳后的阴线看跌',
    rule: (first, second) => signed(second.color, first.color !== second.color && first.isLong && second.isLong
      && within(second.close, first.close, first.equal)),
  },
  {
    talib: 'CDLSEPARATINGLINES', title: '分离线', aliases: ['分手线', 'separating lines'], bars: 2, lookback: 11,
    meaning: '与前一根反向、开盘价相同的捉腰带线，偏原趋势延续：阳线看涨，阴线看跌',
    rule: (first, second) => signed(second.color, first.color !== second.color
      && within(second.open, first.open, first.equal) && isBeltHold(second)),
  },
  {
    talib: 'CDLKICKING', title: '反冲形态', aliases: ['kicking'], bars: 2, lookback: 11,
    meaning: '两根反向的光头光脚线之间留有缺口，信号较强：后一根为阳线看涨，为阴线看跌',
    rule: (first, second) => signed(second.color, isKicking(first, second)),
  },
  {
    talib: 'CDLKICKINGBYLENGTH', title: '反冲形态（较长一根定方向）', aliases: ['由较长缺影线决定的反冲形态', 'kicking by length'], bars: 2, lookback: 11,
    meaning: '与反冲形态相同，但方向取两根中实体较长的一根：阳线看涨，阴线看跌',
    rule: (first, second) => signed(second.body > first.body ? second.color : first.color, isKicking(first, second)),
  },
  {
    talib: 'CDLMATCHINGLOW', title: '相同低价', aliases: ['matching low'], bars: 2, lookback: 6,
    meaning: '下跌中两根阴线收在同一价位，形成支撑，偏看涨反转',
    rule: (first, second) => bullish(first.black && second.black && within(second.close, first.close, first.equal)),
  },
];

/** Share of the first body that the third candle of a star must take back. */
const STAR_PENETRATION = 0.3;

/** The first and third candle of a top: a long white one, and a black one that closes deep inside or below it. */
function turnsDown(first: Candle, third: Candle): boolean {
  return first.white && first.isLong && third.black && third.body > third.shortBody
    && third.close < first.close - first.body * STAR_PENETRATION;
}

/** The mirror image for a bottom, except that TA-Lib rounds the line once here and twice above. */
function turnsUp(first: Candle, third: Candle): boolean {
  return first.black && first.isLong && third.white && third.body > third.shortBody
    && third.close > fma(first.body, STAR_PENETRATION, first.close);
}

/** Three white candles with rising closes; each opens above the previous open and near or below the previous close. */
function advances(first: Candle, second: Candle, third: Candle): boolean {
  const follows = (candle: Candle, previous: Candle) => candle.close > previous.close
    && candle.open > previous.open && candle.open <= previous.close + previous.near;
  return first.white && second.white && third.white && follows(second, first) && follows(third, second);
}

/** The ways TA-Lib accepts for an advance to lose strength. */
function weakens(first: Candle, second: Candle, third: Candle): boolean {
  return (second.body < first.body - first.far && third.body < second.body + second.near)
    || third.body < second.body - second.far
    || (third.body < second.body && second.body < first.body
      && (third.upperShadow > third.shortShadow || second.upperShadow > second.shortShadow))
    || (third.body < second.body && third.upperShadow > third.longShadow);
}

/** Three black candles with falling closes, each closing at its low. */
function declines(first: Candle, second: Candle, third: Candle): boolean {
  return first.black && second.black && third.black && first.close > second.close && second.close > third.close
    && first.noLowerShadow && second.noLowerShadow && third.noLowerShadow;
}

const THREE_CANDLES: readonly Recipe[] = [
  {
    talib: 'CDLMORNINGSTAR', title: '早晨之星', aliases: ['启明星', '晨星', '希望之星', 'morning star'], bars: 3, lookback: 12,
    meaning: '下跌后长阴线、低位小实体、再一根收进首根实体的阳线，偏看涨反转',
    rule: (first, star, third) => bullish(star.isBelow(first) && star.body <= star.shortBody && turnsUp(first, third)),
  },
  {
    talib: 'CDLMORNINGDOJISTAR', title: '早晨十字星', aliases: ['十字启明星', '十字晨星', '希望十字星', 'morning doji star'], bars: 3, lookback: 12,
    meaning: '中间一根是十字星的早晨之星，下跌后出现，偏看涨反转',
    rule: (first, star, third) => bullish(star.isBelow(first) && star.isDoji && turnsUp(first, third)),
  },
  {
    talib: 'CDLEVENINGSTAR', title: '黄昏之星', aliases: ['黄昏星', '暮星', 'evening star'], bars: 3, lookback: 12,
    meaning: '上涨后长阳线、高位小实体、再一根收进首根实体的阴线，偏看跌反转',
    rule: (first, star, third) => bearish(star.isAbove(first) && star.body <= star.shortBody && turnsDown(first, third)),
  },
  {
    talib: 'CDLEVENINGDOJISTAR', title: '黄昏十字星', aliases: ['十字黄昏星', '十字暮星', 'evening doji star'], bars: 3, lookback: 12,
    meaning: '中间一根是十字星的黄昏之星，上涨后出现，偏看跌反转',
    rule: (first, star, third) => bearish(star.isAbove(first) && star.isDoji && turnsDown(first, third)),
  },
  {
    // Unlike the other stars, this one is measured by gaps between the full ranges, shadows included.
    talib: 'CDLABANDONEDBABY', title: '弃婴形态', aliases: ['弃婴', 'abandoned baby'], bars: 3, lookback: 12,
    meaning: '十字星与前后两根都隔着缺口，反转信号较强：底部看涨，顶部看跌',
    rule: (first, star, third) => signed(third.color, star.isDoji && (
      (star.low > first.high && third.high < star.low && turnsDown(first, third))
      || (star.high < first.low && third.low > star.high && turnsUp(first, third)))),
  },
  {
    // All three bodies are held against the doji limit of the first one.
    talib: 'CDLTRISTAR', title: '三星形态', aliases: ['tristar'], bars: 3, lookback: 12,
    meaning: '连续三根十字星、中间一根跳空，偏反转：向下跳空看涨，向上跳空看跌',
    rule: (first, star, third) => {
      if (![first, star, third].every(candle => candle.body <= first.dojiBody)) return 0;
      if (star.isAbove(first)) return bearish(third.top < star.top);
      return bullish(star.isBelow(first) && third.bottom > star.bottom);
    },
  },
  {
    talib: 'CDL3INSIDE', title: '三内升/三内降', bars: 3, lookback: 12,
    aliases: ['三内升', '三内降', '三内部上涨和下跌', '内困三日翻红', '内困三日翻黑', 'three inside up', 'three inside down'],
    meaning: '孕线之后第三根收盘确认，偏反转：三内升看涨，三内降看跌',
    rule: (first, second, third) => signed(-first.color, first.isLong && second.body <= second.shortBody
      && containment(second, first) === 100 && first.color !== third.color
      && (first.white ? third.close < first.open : third.close > first.open)),
  },
  {
    talib: 'CDL3OUTSIDE', title: '三外升/三外降', bars: 3, lookback: 3,
    aliases: ['三外升', '三外降', '三外部上涨和下跌', '外侧三日上升', '外侧三日下跌', 'three outside up', 'three outside down'],
    meaning: '吞没之后第三根继续同向收盘，偏反转：三外升看涨，三外降看跌',
    rule: (first, second, third) => signed(second.color, first.color !== second.color && containment(first, second) === 100
      && (second.white ? third.close > second.close : third.close < second.close)),
  },
  {
    talib: 'CDL3WHITESOLDIERS', title: '红三兵', aliases: ['三个白兵', '白三兵', 'three white soldiers', 'three advancing white soldiers'], bars: 3, lookback: 12,
    meaning: '下跌后连续三根阳线稳步走高，偏看涨反转',
    rule: (first, second, third) => bullish(advances(first, second, third)
      && first.noUpperShadow && second.noUpperShadow && third.noUpperShadow
      && second.body > first.body - first.far && third.body > second.body - second.far && third.body > third.shortBody),
  },
  {
    talib: 'CDLADVANCEBLOCK', title: '大敌当前', aliases: ['前方受阻', '升势受阻', 'advance block'], bars: 3, lookback: 12,
    meaning: '上涨中三根阳线一根比一根吃力，偏看跌反转',
    rule: (first, second, third) => bearish(advances(first, second, third)
      && first.isLong && first.upperShadow < first.shortShadow && weakens(first, second, third)),
  },
  {
    talib: 'CDLSTALLEDPATTERN', title: '停顿形态', aliases: ['升势停顿', 'stalled pattern', 'deliberation'], bars: 3, lookback: 12,
    meaning: '上涨中两根长阳线后只剩一根小阳线，涨势停顿，偏看跌反转',
    rule: (first, second, third) => bearish(first.white && second.white && third.white
      && third.close > second.close && second.close > first.close
      && first.isLong && second.isLong && second.noUpperShadow
      && second.open > first.open && second.open <= first.close + first.near
      && third.body < third.shortBody && third.open >= second.close - third.body - second.near),
  },
  {
    talib: 'CDL3BLACKCROWS', title: '三只乌鸦', aliases: ['三只黑乌鸦', '暴跌三杰', 'three black crows'], bars: 3, context: 1, lookback: 13,
    meaning: '上涨后连续三根阴线逐日走低，偏看跌反转',
    rule: (previous, first, second, third) => bearish(previous.white && previous.high > first.close
      && declines(first, second, third) && first.spans(second.open) && second.spans(third.open)),
  },
  {
    talib: 'CDLIDENTICAL3CROWS', title: '三胞胎乌鸦', aliases: ['identical three crows'], bars: 3, lookback: 12,
    meaning: '上涨后三根阴线逐日走低，每根都从前一根收盘价附近开盘，偏看跌反转',
    rule: (first, second, third) => bearish(declines(first, second, third)
      && within(second.open, first.close, first.equal) && within(third.open, second.close, second.equal)),
  },
  {
    talib: 'CDL2CROWS', title: '两只乌鸦', aliases: ['two crows'], bars: 3, lookback: 12,
    meaning: '上涨中长阳线后跳空，再连收两根阴线回到首根实体内，偏看跌反转',
    rule: (first, second, third) => bearish(first.white && first.isLong && second.black && second.isAbove(first)
      && third.black && second.spans(third.open) && first.spans(third.close)),
  },
  {
    talib: 'CDLUPSIDEGAP2CROWS', title: '向上跳空两只乌鸦', aliases: ['双飞乌鸦', 'upside gap two crows'], bars: 3, lookback: 12,
    meaning: '上涨中跳空后连收两根阴线，后一根包住前一根但没有补上缺口，偏看跌反转',
    rule: (first, second, third) => bearish(first.white && first.isLong
      && second.black && second.isAbove(first) && second.body <= second.shortBody
      && third.black && third.open > second.open && third.close < second.close && third.close > first.close),
  },
  {
    talib: 'CDL3STARSINSOUTH', title: '南方三星', aliases: ['three stars in the south'], bars: 3, lookback: 12,
    meaning: '下跌后三根阴线的波幅逐根收窄，偏看涨反转',
    rule: (first, second, third) => bullish(first.black && second.black && third.black
      && first.isLong && first.lowerShadow > first.longShadow
      && second.body < first.body && second.open > first.close && second.open <= first.high
      && second.low < first.close && second.low >= first.low && second.lowerShadow > second.veryShortShadow
      && third.body < third.shortBody && third.noLowerShadow && third.noUpperShadow
      && third.low > second.low && third.high < second.high),
  },
  {
    talib: 'CDLUNIQUE3RIVER', title: '奇特三河床', aliases: ['奇特三川', 'unique three river bottom'], bars: 3, lookback: 12,
    meaning: '下跌后第二根阴线创出新低却收得更高，再接一根小阳线，偏看涨反转',
    rule: (first, second, third) => bullish(first.black && first.isLong
      && second.black && second.close > first.close && second.open <= first.open && second.low < first.low
      && third.white && third.body < third.shortBody && third.open > second.low),
  },
  {
    talib: 'CDLSTICKSANDWICH', title: '条形三明治', aliases: ['stick sandwich'], bars: 3, lookback: 7,
    meaning: '下跌中两根收盘价相同的阴线夹着一根阳线，形成支撑，偏看涨反转',
    rule: (first, second, third) => bullish(first.black && second.white && third.black
      && second.low > first.close && within(third.close, first.close, first.equal)),
  },
  {
    talib: 'CDLTASUKIGAP', title: '跳空并列阴阳线', aliases: ['tasuki gap'], bars: 3, lookback: 7,
    meaning: '跳空后的反向K线没有补上缺口，偏跳空方向延续：向上看涨，向下看跌',
    rule: (first, second, third) => signed(second.color, second.color !== third.color && second.spans(third.open)
      && (second.white
        ? second.isAbove(first) && third.close < second.open && third.close > first.top
        : second.isBelow(first) && third.close > second.open && third.close < first.bottom)
      && Math.abs(second.body - third.body) < second.near),
  },
  {
    talib: 'CDLXSIDEGAP3METHODS', title: '上升/下降跳空三法', bars: 3, lookback: 2,
    aliases: ['上升跳空三法', '下降跳空三法', 'upside gap three methods', 'downside gap three methods'],
    meaning: '跳空后的反向K线补上缺口，仍偏跳空方向延续：向上看涨，向下看跌',
    rule: (first, second, third) => signed(first.color, first.color === second.color && second.color !== third.color
      && (first.white ? second.isAbove(first) : second.isBelow(first))
      && second.spans(third.open) && first.spans(third.close)),
  },
  {
    talib: 'CDLGAPSIDESIDEWHITE', title: '跳空并列阳线', bars: 3, lookback: 7,
    aliases: ['向上跳空并列阳线', '向下跳空并列阳线', 'side-by-side white lines'],
    meaning: '跳空后两根相近的阳线守住缺口，偏跳空方向延续：向上看涨，向下看跌',
    rule: (first, second, third) => {
      const up = second.isAbove(first) && third.isAbove(first);
      const down = second.isBelow(first) && third.isBelow(first);
      return signed(up ? 1 : -1, second.white && third.white && (up || down)
        && within(third.body, second.body, second.near) && within(third.open, second.open, second.equal));
    },
  },
];

/** Highs and lows of a candle compared with those of the candle before it. */
const isLower = (candle: Candle, previous: Candle) => candle.high < previous.high && candle.low < previous.low;
const isHigher = (candle: Candle, previous: Candle) => candle.high > previous.high && candle.low > previous.low;
const isInside = (candle: Candle, previous: Candle) => candle.high < previous.high && candle.low > previous.low;

/** Share of the first body that the pullback of a mat hold may give back. */
const MAT_HOLD_PENETRATION = 0.5;

const FOUR_AND_FIVE_CANDLES: readonly Recipe[] = [
  {
    talib: 'CDL3LINESTRIKE', title: '三线打击', aliases: ['three-line strike'], bars: 4, lookback: 8,
    meaning: '三根同向K线被第四根反向K线一举吞回，经典读法仍偏原方向延续：三连阳看涨，三连阴看跌',
    rule: (first, second, third, fourth) => {
      const opensNear = (candle: Candle, previous: Candle) => candle.open >= previous.bottom - previous.near
        && candle.open <= previous.top + previous.near;
      return signed(third.color, first.color === second.color && second.color === third.color && third.color !== fourth.color
        && opensNear(second, first) && opensNear(third, second)
        && (third.white
          ? third.close > second.close && second.close > first.close && fourth.open > third.close && fourth.close < first.open
          : third.close < second.close && second.close < first.close && fourth.open < third.close && fourth.close > first.open));
    },
  },
  {
    talib: 'CDLCONCEALBABYSWALL', title: '藏婴吞没', aliases: ['concealing baby swallow'], bars: 4, lookback: 13,
    meaning: '下跌末端四根阴线，第四根把带上影线的第三根整个吞没，偏看涨反转',
    rule: (first, second, third, fourth) => bullish(first.black && second.black && third.black && fourth.black
      && first.noLowerShadow && first.noUpperShadow && second.noLowerShadow && second.noUpperShadow
      && third.isBelow(second) && third.upperShadow > third.veryShortShadow && third.high > second.close
      && fourth.high > third.high && fourth.low < third.low),
  },
  {
    talib: 'CDLBREAKAWAY', title: '脱离形态', aliases: ['breakaway'], bars: 5, lookback: 14,
    meaning: '跳空后继续推进，第五根反向K线收回到缺口内，偏反转：阳线看涨，阴线看跌',
    rule: (first, second, third, fourth, fifth) => {
      if (!first.isLong || first.color !== second.color || second.color !== fourth.color || fourth.color === fifth.color) return 0;
      return signed(fifth.color, first.black
        ? second.isBelow(first) && isLower(third, second) && isLower(fourth, third)
          && fifth.close > second.open && fifth.close < first.close
        : second.isAbove(first) && isHigher(third, second) && isHigher(fourth, third)
          && fifth.close < second.open && fifth.close > first.close);
    },
  },
  {
    talib: 'CDLLADDERBOTTOM', title: '梯底', aliases: ['ladder bottom'], bars: 5, lookback: 14,
    meaning: '下跌中连续四根阴线后，一根高开的阳线收过前高，偏看涨反转',
    rule: (first, second, third, fourth, fifth) => bullish(first.black && second.black && third.black && fourth.black && fifth.white
      && first.open > second.open && second.open > third.open && first.close > second.close && second.close > third.close
      && fourth.upperShadow > fourth.veryShortShadow && fifth.open > fourth.open && fifth.close > fourth.high),
  },
  {
    talib: 'CDLMATHOLD', title: '铺垫形态', aliases: ['mat hold'], bars: 5, lookback: 14,
    meaning: '上涨中跳空后小幅回落，再以阳线创出新高，偏看涨延续',
    rule: (first, second, third, fourth, fifth) => {
      const floor = first.close - first.body * MAT_HOLD_PENETRATION;
      const holds = (candle: Candle) => candle.bottom < first.close && candle.bottom > floor;
      return bullish(first.white && first.isLong && second.black && second.isAbove(first) && fifth.white
        && [second, third, fourth].every(candle => candle.body < candle.shortBody && fifth.close > candle.high)
        && holds(third) && holds(fourth) && third.top < second.open && fourth.top < third.top
        && fifth.open > fourth.close);
    },
  },
  {
    talib: 'CDLRISEFALL3METHODS', title: '上升/下降三法', bars: 5, lookback: 14,
    aliases: ['上升三法', '下降三法', '上升三部曲', '下降三部曲', 'rising three methods', 'falling three methods'],
    meaning: '长实体后三根反向小K线休整，再一根同向长实体，偏原趋势延续：上升三法看涨，下降三法看跌',
    rule: (first, second, third, fourth, fifth) => {
      const pause = [second, third, fourth];
      return signed(first.color, first.isLong && fifth.isLong && fifth.color === first.color
        && pause.every(candle => candle.color !== first.color && candle.body < candle.shortBody
          && candle.bottom < first.high && candle.top > first.low)
        && (first.white
          ? second.close > third.close && third.close > fourth.close && fifth.open > fourth.close && fifth.close > first.close
          : second.close < third.close && third.close < fourth.close && fifth.open < fourth.close && fifth.close < first.close));
    },
  },
];

const HIKKAKES: readonly Recipe[] = [
  {
    talib: 'CDLHIKKAKE', title: '陷阱形态', aliases: ['hikkake'], bars: 3, lookback: 5, confirmable: true,
    meaning: '内包线之后的假突破，价格往往反向走：100 看涨，-100 看跌；±200 表示随后三根内收盘确认',
    rule: (first, inside, breakout) => {
      if (!isInside(inside, first)) return 0;
      return isLower(breakout, inside) ? 100 : bearish(isHigher(breakout, inside));
    },
  },
  {
    talib: 'CDLHIKKAKEMOD', title: '修正陷阱形态', aliases: ['modified hikkake'], bars: 4, lookback: 10, confirmable: true,
    meaning: '连续两根内包线之后的假突破，偏反转：100 看涨，-100 看跌；±200 表示随后三根内收盘确认',
    rule: (first, second, inside, breakout) => {
      if (!isInside(second, first) || !isInside(inside, second)) return 0;
      if (isLower(breakout, inside)) return bullish(second.close <= second.low + second.near);
      return bearish(isHigher(breakout, inside) && second.close >= second.high - second.near);
    },
  },
];

function define(recipe: Recipe): PatternDefinition {
  const { talib, title, aliases, meaning, bars, lookback } = recipe;
  return {
    id: `cdl_${talib.slice(3).toLowerCase()}`,
    talib, title, aliases, meaning, bars, lookback,
    detect: prices => detect(recipe, prices),
  };
}

export const PATTERNS: readonly PatternDefinition[] = [
  ...SINGLE_CANDLES, ...TWO_CANDLES, ...THREE_CANDLES, ...FOUR_AND_FIVE_CANDLES, ...HIKKAKES,
].map(define);
