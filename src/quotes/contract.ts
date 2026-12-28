import type { BarRequest, Bars } from './types.js';

export const DAILY_QUOTE = Symbol('dailyQuote');

/** Built from the same bars as the display, before view truncation and price rounding. */
export function dailyQuote(request: BarRequest, bars: Bars, start: string, truncated: boolean) {
  if (request.market !== 'cn' || request.timeframe !== 'daily') return undefined;
  const baseDate = bars.adjust === 'none' ? null : bars.adjustmentBase ?? bars.times[bars.adjust === 'qfq' ? bars.times.length - 1 : 0];
  const currency = bars.units.amount === '元' ? 'CNY' : bars.units.amount;
  const basis = {
    adjust: bars.adjust, baseDate, frequency: request.timeframe, currency,
    volumeUnit: bars.units.volume, amountUnit: currency,
  };
  const { fields } = bars;
  const series = bars.times.flatMap((date, i) => {
    if (date < start) return [];
    const read = (key: string) => Number.isFinite(fields[key]?.[i]) ? fields[key][i] : null;
    return [{
      date, open: read('open'), high: read('high'), low: read('low'), close: read('close'),
      volume: read(fields.raw_volume ? 'raw_volume' : 'volume'), amount: read('amount'),
    }];
  });
  return { code: request.code, start, end: request.end, basis, series, truncated, live: bars.live };
}

export type DailyQuote = NonNullable<ReturnType<typeof dailyQuote>>;
