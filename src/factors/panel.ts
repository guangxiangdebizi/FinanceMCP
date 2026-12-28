/** Puts many securities on one calendar, each day with the prices that were quoted on that day. */
import type { Instrument, Panel, TradingState } from './evaluate.js';
import type { Series } from './kernels.js';

export interface PanelMember {
  readonly code: string;
  /** YYYYMMDD, oldest first. */
  readonly times: readonly string[];
  /** As traded, not adjusted. */
  readonly fields: Readonly<Record<string, Series>>;
  /** Cumulative adjustment factor; absent when prices need none. */
  readonly factor?: Series;
}

export interface DatedPanel {
  readonly panel: Panel & Required<Pick<Panel, 'calendar'>>;
  /** Trading days of the market, oldest first. */
  readonly dates: readonly string[];
}

const PRICES = new Set(['open', 'high', 'low', 'close', 'vwap', 'up_limit', 'down_limit']);
/**
 * After a halt of more than two weeks the first bar is a new valuation, not a daily move, and a window across
 * it would compare two different companies.
 */
const LONGEST_HALT = 10;

export function suspensionOnly(trading: readonly TradingState[], previous: number, current: number) {
  for (let i = previous + 1; i < current; i++) if (trading[i] !== 'suspended') return false;
  return true;
}

/** Keep opening fills in the original panel member even if no closing signal was possible. */
function signalBars(member: PanelMember): PanelMember {
  const { times, fields, factor } = member;
  const positions = times.flatMap((_, i) => {
    const price = fields.close?.[i] * (factor?.[i] ?? 1);
    return Number.isFinite(price) && price !== 0 ? [i] : [];
  });
  if (positions.length === times.length) return member;
  const pick = (values: Series) => Float64Array.from(positions, i => values[i]);
  return {
    code: member.code, times: positions.map(i => times[i]), factor: factor && pick(factor),
    fields: Object.fromEntries(Object.entries(fields).map(([name, values]) => [name, pick(values)])),
  };
}

/** Positions where a new stretch starts: the factor changed, or trading resumed after a long halt. */
function stretches({ times, factor }: PanelMember, row: Int32Array, trading?: readonly TradingState[]): { start: number; fresh: boolean }[] {
  return times.flatMap((_, index) => {
    if (index === 0) return [{ start: 0, fresh: true }];
    const gap = row[index] - row[index - 1];
    // Don't bridge an unknown listing history. Only a known short suspension preserves warm-up.
    const resumed = gap > LONGEST_HALT || (!!trading && !suspensionOnly(trading, row[index - 1], row[index]));
    const rescaled = factor !== undefined && Math.abs(factor[index] / factor[index - 1] - 1) > 1e-9;
    return resumed || rescaled ? [{ start: index, fresh: resumed }] : [];
  });
}

/**
 * `history` is the number of bars a formula looks back. Rescaling prices to every single day is what keeps a
 * comparison between securities honest: prices adjusted to today or to the listing would rank them by their
 * dividends and splits, and a formula could see a dividend before it was paid.
 */
export function buildPanel(
  members: readonly PanelMember[], history: number, constants: Readonly<Record<string, number>>, groups?: Panel['groups'],
  membership?: Panel['membership'],
): DatedPanel {
  const dates = membership?.dates ?? [...new Set(members.flatMap(member => member.times))].sort();
  const position = new Map(dates.map((date, index) => [date, index]));
  const entries = members.flatMap((input, owner) => {
    const member = membership?.trading ? signalBars(input) : input;
    const row = Int32Array.from(member.times, time => position.get(time)!);
    const starts = stretches(member, row, membership?.trading?.[owner]);
    let floor = 0;
    return starts.map(({ start, fresh }, order) => {
      if (fresh) floor = start;
      const end = starts[order + 1]?.start ?? member.times.length;
      return { member, owner, row, start, end, begin: Math.max(floor, start - history) };
    });
  });

  const instruments = entries.map(({ member, start, begin, end }): Instrument => {
    const length = end - begin;
    const cache = new Map<string, Series | undefined>();
    const read = (name: string): Series | undefined => {
      if (name in constants) return new Float64Array(length).fill(constants[name]);
      const values = member.fields[name]?.subarray(begin, end);
      const factor = member.factor?.subarray(begin, end);
      if (!values || !factor) return values;
      const base = member.factor![start];
      if (PRICES.has(name)) return values.map((value, index) => (value * factor[index]) / base);
      return name === 'volume' ? values.map((value, index) => (value * base) / factor[index]) : values;
    };
    return {
      length,
      field(name) {
        if (!cache.has(name)) cache.set(name, read(name));
        return cache.get(name);
      },
    };
  });
  return {
    dates,
    panel: {
      instruments,
      groups,
      membership,
      calendar: {
        dates: dates.length,
        securities: members.length,
        rows: entries.map(({ row, begin, end }) => row.subarray(begin, end)),
        owner: Int32Array.from(entries, entry => entry.owner),
        from: Int32Array.from(entries, ({ start, begin }) => start - begin),
      },
    },
  };
}
