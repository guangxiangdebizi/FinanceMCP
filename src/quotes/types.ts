/** Price history in one shape for every source: oldest first, base units, unadjusted unless stated. */
import type { Series } from '../factors/kernels.js';
import type { ProviderContext } from '../providers/types.js';

export const TIMEFRAMES = ['1min', '5min', '15min', '30min', '60min', 'daily', 'weekly', 'monthly'] as const;
export type Timeframe = typeof TIMEFRAMES[number];

/** `none` as traded, `qfq` scaled to the newest price, `hfq` scaled to the first one. */
export const ADJUSTMENTS = ['none', 'qfq', 'hfq'] as const;
export type Adjustment = typeof ADJUSTMENTS[number];

export interface BarRequest {
  /** As the source spells it, e.g. 600519.SH or BTCUSDT. */
  readonly code: string;
  /** A `market_type` of stock_data, or `index`. */
  readonly market: string;
  readonly timeframe: Timeframe;
  /** YYYYMMDD in the market's own time zone, both ends included. */
  readonly start: string;
  readonly end: string;
  readonly adjust?: Adjustment;
  /** Base fields the caller will read, so that extra data is fetched only when it is used. */
  readonly fields?: ReadonlySet<string>;
}

export interface Bars {
  readonly code: string;
  /** YYYYMMDD, or YYYYMMDDHHmmss for minutes, in the market's own time zone. */
  readonly times: readonly string[];
  /** Volume in single units, turnover in the quote currency. A field the source lacks is absent. */
  readonly fields: Readonly<Record<string, Series>>;
  readonly units: { readonly volume: string; readonly amount: string };
  /** What the prices are, which can differ from what was asked. */
  readonly adjust: Adjustment;
  /** The newest bar is not finished. */
  readonly live: boolean;
  readonly notes: readonly string[];
}

/** A named set of instruments a source can list, e.g. the members of an index. */
export interface Universe {
  readonly label: string;
  readonly codes: readonly string[];
  /** Industry or other groups, by grouping name, in the order of `codes`. */
  readonly groups?: Readonly<Record<string, readonly string[]>>;
  readonly notes?: readonly string[];
}

/** Optional part of a source: lets other features read its prices without knowing the source. */
export interface BarSource {
  readonly markets: readonly string[];
  supports(request: Pick<BarRequest, 'market' | 'timeframe' | 'adjust'>): boolean;
  /** Throws ProviderError `empty` when there are no bars. */
  bars(request: BarRequest, ctx: ProviderContext): Promise<Bars>;
  /** Many instruments at once, when that is cheaper than one call each. */
  panel?(requests: readonly BarRequest[], ctx: ProviderContext): Promise<readonly (Bars | undefined)[]>;
  /** Words this source accepts as a universe, for the caller to choose from. */
  readonly universes?: string;
  universe?(name: string, date: string, ctx: ProviderContext): Promise<Universe | undefined>;
}
