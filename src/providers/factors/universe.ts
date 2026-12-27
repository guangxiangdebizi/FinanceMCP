/** Loads what the factor interfaces work on: one security or a universe, with the history the formulas need. */
import { fieldsOf, groupsOf, type Node } from '../../factors/compile.js';
import { byDate, memberAt, type Membership } from '../../factors/evaluate.js';
import { cachedValues } from '../../quotes/values.js';
import { buildPanel, type DatedPanel, type PanelMember } from '../../factors/panel.js';
import { empty, type Series } from '../../factors/kernels.js';
import { barsPerYear, marketToday, sessionOf, startWithHistory } from '../../quotes/sessions.js';
import type { BarRequest, Bars, BarService, Timeframe, Universe } from '../../quotes/types.js';
import { ProviderError } from '../types.js';

/** Most clients give up on a tool call after 60 seconds. What was loaded by then is kept, so the next call goes on from there. */
const LOAD_MS = 40_000;

const MARKETS: readonly (readonly [RegExp, string])[] = [
  [/^(?:000\d{3}\.SH|399\d{3}\.SZ|\w{4,}\.CSI)$/, 'index'],
  [/^(?:5\d{5}\.SH|1[568]\d{4}\.SZ)$/, 'fund'],
  [/^\d{6}\.(?:SH|SZ|BJ)$/, 'cn'],
  [/^\d{4,5}\.HK$/, 'hk'],
  [/^\w+\.(?:SHF|DCE|CZC|CZCE|CFX|INE|GFE|GFEX)$/, 'futures'],
  [/(?:USDT|USDC|FDUSD)$|[-/]|^(?:BTC|ETH)$/, 'crypto'],
  [/^[A-Z][A-Z.]{0,9}$/, 'us'],
];

export function marketOf(code: string, given?: string): string {
  const market = given ?? MARKETS.find(([pattern]) => pattern.test(code.toUpperCase()))?.[1];
  if (!market) throw new ProviderError('invalid_input', `看不出 ${code.slice(0, 20)} 属于哪个市场，请用 market 指定，如 cn、hk、us、crypto`);
  return market;
}

export function requireQuotes(quotes: BarService | undefined): BarService {
  if (!quotes) throw new ProviderError('unsupported', '当前环境没有接入行情');
  return quotes;
}

export interface Selection {
  readonly codes?: readonly string[];
  readonly universe?: string;
  readonly market?: string;
}

export async function selectUniverse(quotes: BarService, { codes, universe, market }: Selection, date: string): Promise<Universe & { readonly given: boolean }> {
  if (universe) return { ...await quotes.universe(universe, date), given: false };
  if (!codes?.length) throw new ProviderError('invalid_input', `请给出 codes 或 universe。可用的 universe：${quotes.universes.join('；') || '当前没有'}`);
  const unique = [...new Set(codes.map(code => code.trim().toUpperCase()))];
  const markets = [...new Set(unique.map(code => marketOf(code, market)))];
  if (markets.length > 1) throw new ProviderError('invalid_input', `一次只能比较同一个市场的标的，这里有 ${markets.join('、')}`);
  return { label: `给出的 ${unique.length} 只标的`, market: markets[0], codes: unique, given: true };
}

export interface LoadedPanel extends DatedPanel {
  /** Original universe positions surviving the price request. */
  readonly kept: readonly number[];
  /** In the order of the panel's securities. */
  readonly members: readonly PanelMember[];
  readonly source: string;
  readonly missing: readonly string[];
  readonly notes: readonly string[];
  /** First date that belongs to the requested range. */
  readonly from: number;
}

const historyOf = (nodes: readonly Node[]) => Math.max(0, ...nodes.map(node => node.history));

/** Bars a formula reads before the first date, with room for the days a security did not trade. */
const DATES_PER_BAR = 1.1;

export async function loadPanel(
  quotes: BarService, universe: Universe, nodes: readonly Node[], range: { start: string; end: string; timeframe?: Timeframe; membership?: Membership }, extra: readonly string[] = [],
): Promise<LoadedPanel> {
  const { timeframe = 'daily', membership } = range;
  const { market } = universe;
  const history = historyOf(nodes);
  const fields = new Set([...fieldsOf(nodes), 'factor', ...extra]);
  const groups = !membership && groupsOf(nodes).size > 0 ? await quotes.groups(universe.codes, market, range.start) : undefined;
  const start = membership?.dates[0] ?? startWithHistory(range.start, Math.ceil(history * DATES_PER_BAR), market, timeframe);
  const end = membership?.dates.at(-1) ?? range.end;
  const requests = universe.codes.map((code): BarRequest => ({
    code, market, timeframe, start, end, adjust: 'none', fields,
  }));
  const loaded = await quotes.panel(requests, Date.now() + LOAD_MS);
  if (loaded.unfinished) {
    throw new ProviderError('timeout', `行情还没下载完（${loaded.unfinished}）。已经取到的存在本地，再调用一次会接着下`, undefined, `行情还没下载完（${loaded.unfinished}），已经取到的存在本地，请再调用一次`);
  }
  const present = loaded.bars.flatMap((bars, index) => (bars && bars.times.length > 0 ? [{ bars, index }] : []));
  if (present.length === 0) throw new ProviderError('empty', '所选标的在这段时间没有行情');
  if (membership) {
    const sessions = new Set(membership.dates);
    for (const { bars } of present) {
      const undeclared = bars.times.find(date => !sessions.has(date));
      if (undeclared) throw new ProviderError('invalid_input', `行情日期 ${undeclared} 不在 trading_dates 中，请核实交易日历`);
    }
  }

  const members = present.map(({ bars }): PanelMember => {
    const { factor, ...rest } = bars.fields as Bars['fields'] & { factor?: Series };
    return { code: bars.code, times: bars.times, fields: rest, factor };
  });
  const absent = [...fieldsOf(nodes)].filter(name => !['year', 'lot'].includes(name) && members.every(({ fields: own }) => !own[name]));
  if (absent.length > 0) throw new ProviderError('unsupported', `公式要用到 ${absent.join('、')}，${loaded.source} 没有这些数据`);
  const kept = present.map(({ index }) => index);
  const aligned = membership && {
    ...membership,
    snapshots: membership.snapshots.map(snapshot => ({ ...snapshot, members: kept.map(index => snapshot.members[index]) })),
  };
  const pick = (labels: readonly string[]) => kept.map(index => labels[index]);
  const panel = buildPanel(
    members, history, { year: barsPerYear(market, timeframe), lot: sessionOf(market).lot },
    groups && Object.fromEntries(Object.entries(groups).map(([name, labels]) => [name, pick(labels)])),
    aligned,
  );
  return {
    ...panel,
    kept,
    members,
    source: loaded.source,
    missing: universe.codes.filter((_, index) => !kept.includes(index)),
    notes: [...new Set(present.flatMap(({ bars }) => bars.notes))],
    from: Math.max(0, panel.dates.findIndex(date => date >= range.start)),
  };
}

/** Values of each node: one row of dates per security. */
export async function valuesOf(nodes: readonly Node[], { panel }: LoadedPanel): Promise<Series[][]> {
  const results = await cachedValues(nodes, panel);
  const { membership } = panel;
  return results.map(result => {
    const rows = byDate(result, panel.calendar);
    // Mask final signals, not time-series warmup or prices needed for exits after removal.
    if (membership) rows.forEach((series, which) => {
      for (let date = 0; date < series.length; date += 1) if (!memberAt(membership, which, date)) series[date] = NaN;
    });
    return rows;
  });
}

/** A price on the shared dates, scaled by the cumulative factor so that returns are the investor's. */
export function adjustedPrices(name: string, { members, dates }: LoadedPanel): Series[] {
  const position = new Map(dates.map((date, index) => [date, index]));
  return members.map(({ times, fields, factor }) => {
    const row = empty(dates.length);
    times.forEach((time, index) => { row[position.get(time)!] = (fields[name]?.[index] ?? NaN) * (factor?.[index] ?? 1); });
    return row;
  });
}

export const today = (market: string) => marketToday(market);
