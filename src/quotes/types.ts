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
  /**
   * Base fields the caller will read, so that extra data is fetched only when it is used. `factor` asks for
   * prices as traded together with their cumulative adjustment factor.
   */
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
  readonly market: string;
  readonly codes: readonly string[];
  /** Members as of this day. Absent when only today's list exists, which makes past results look better than they were. */
  readonly asOf?: string;
}

/** Industry of every security, by grouping name (sector, industry, subindustry), in the order asked for. */
export type Groups = Readonly<Record<string, readonly string[]>>;

/** Optional part of a source: lets other features read its prices without knowing the source. */
export interface BarSource {
  readonly markets: readonly string[];
  supports(request: Pick<BarRequest, 'market' | 'timeframe' | 'adjust'>): boolean;
  /** Throws ProviderError `empty` when there are no bars. */
  bars(request: BarRequest, ctx: ProviderContext): Promise<Bars>;
  /** Many instruments at once, when that is cheaper than one call each. Stops at `deadline`; what was fetched stays in the local store. */
  panel?(requests: readonly BarRequest[], deadline: number, ctx: ProviderContext): Promise<PanelResult | undefined>;
  /** Names this source accepts as a universe, for the caller to choose from. */
  readonly universes?: string;
  /** Undefined when the name means nothing to this source. */
  universe?(name: string, date: string, ctx: ProviderContext): Promise<Universe | undefined>;
  groups?(codes: readonly string[], market: string, date: string, ctx: ProviderContext): Promise<Groups | undefined>;
}

export interface PanelResult {
  /** In the order of the requests. */
  readonly bars: readonly (Bars | undefined)[];
  /** What is still missing because time ran out, e.g. "还差 120 天"; absent when complete. */
  readonly unfinished?: string;
}

/** Prices for features that do not care where they come from. Uses the caller's own sources, credentials and priority. */
export interface BarService {
  /** Markets that a configured source can serve. */
  readonly markets: readonly string[];
  readonly universes: readonly string[];
  bars(request: BarRequest): Promise<{ readonly bars: Bars; readonly source: string }>;
  panel(requests: readonly BarRequest[], deadline: number): Promise<PanelResult & { readonly source: string }>;
  universe(name: string, date: string): Promise<Universe & { readonly source: string }>;
  groups(codes: readonly string[], market: string, date: string): Promise<Groups>;
}
