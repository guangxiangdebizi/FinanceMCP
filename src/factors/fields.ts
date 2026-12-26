/** Names for the data of one instrument. Base fields come from the source; the others are written in the factor language. */

/**
 * Canonical name first. `year` is the number of bars in a year, used to annualise: 252 trading days
 * for securities, 365 for assets that never close. `lot` is the number of shares in one 手, 1 where
 * nobody counts in lots. `index500` is the CSI 500, the benchmark of the Guotai Junan report.
 */
const BASE: readonly (readonly string[])[] = [
  ['open', 'o'], ['high', 'h'], ['low', 'l'], ['close', 'c'],
  ['volume'], ['amount', 'amo'], ['vwap'], ['lot'],
  ['cap', 'total_mv'], ['float_cap', 'circ_mv'], ['turnover', 'turnover_rate', 'hsl'],
  ['pe_ttm', 'pe'], ['pb'], ['ps_ttm', 'ps'], ['dv_ttm'],
  ['index_open', 'indexo'], ['index_close', 'indexc'], ['index500_open'], ['index500_close'],
  ['year'],
];

const DERIVED: Readonly<Record<string, string>> = {
  returns: 'pct(close,1)',
  // Charting software counts volume in lots, so its formulas need VOL and V in lots too.
  vol: 'volume/lot',
  hl2: '(high+low)/2',
  hlc3: '(high+low+close)/3',
  ohlc4: '(open+high+low+close)/4',
  hlcc4: '(high+low+2*close)/4',
  tr: 'max(high-low, abs(high-delay(close,1)), abs(low-delay(close,1)))',
};
const DERIVED_ALIASES: Readonly<Record<string, string>> = { v: 'vol', ret: 'returns', typ: 'hlc3', truerange: 'tr' };

const canonical = new Map(BASE.flatMap(names => names.map(name => [name, names[0]] as const)));

/** What a missing base field means, in the caller's words. */
export const FIELD_LABELS: Readonly<Record<string, string>> = {
  open: '开盘价', high: '最高价', low: '最低价', close: '收盘价', volume: '成交量', amount: '成交额', vwap: '成交均价',
  cap: '总市值', float_cap: '流通市值', turnover: '换手率', pe_ttm: '市盈率', pb: '市净率', ps_ttm: '市销率', dv_ttm: '股息率',
  index_open: '基准指数开盘', index_close: '基准指数收盘', index500_open: '中证500 开盘', index500_close: '中证500 收盘',
  year: '每年K线数', lot: '每手股数',
};

export function baseField(name: string): string | undefined {
  return canonical.get(name);
}

/** The formula behind a derived field. adv20 is the 20-day average turnover, as the WorldQuant paper defines it. */
export function derivedField(name: string): string | undefined {
  const key = DERIVED_ALIASES[name] ?? name;
  if (Object.hasOwn(DERIVED, key)) return DERIVED[key];
  const average = /^adv(\d{1,3})$/.exec(name);
  return average ? `mean(amount,${average[1]})` : undefined;
}

export function isField(name: string): boolean {
  const key = name.toLowerCase();
  return canonical.has(key) || derivedField(key) !== undefined;
}

export const FIELD_NAMES: readonly string[] = [...canonical.keys(), ...Object.keys(DERIVED), ...Object.keys(DERIVED_ALIASES)];
