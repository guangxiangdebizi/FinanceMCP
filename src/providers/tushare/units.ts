import { convertUnit, parseNumber, type Unit } from '../../utils/units.js';

/** Raw unit of `amount` in each Tushare quote interface. HK and US amounts are in the local currency; for weekly and monthly see normalizeStockBar. */
const AMOUNT_UNITS: Readonly<Record<string, Unit>> = {
  daily: '千元',
  fund_daily: '千元',
  hk_daily: '元',
  us_daily: '元',
  stk_mins: '元',
  repo_daily: '万元',
  cb_daily: '万元',
  opt_daily: '万元',
  fut_daily: '万元',
};

const SHARES_PER_LOT = 100;
/** Prices are rounded to the cent, so the average may miss the range by a little. */
const RANGE_TOLERANCE = 0.01;

export function formatTushareAmountWan(value: unknown, apiName: string): string {
  const amount = parseNumber(value);
  const unit = Object.hasOwn(AMOUNT_UNITS, apiName) ? AMOUNT_UNITS[apiName] : undefined;
  if (amount === undefined || !unit) return 'N/A';
  return convertUnit(amount, unit, '万元').toFixed(2);
}

type QuoteRow = Readonly<Record<string, unknown>>;

/**
 * Weekly and monthly A-share bars do not document their units, and Tushare has
 * delivered both 手/千元 and 股/元. The average price settles it for each row:
 * amount divided by shares must lie between the low and the high of the bar.
 */
export function normalizeStockBar(row: QuoteRow): { shares?: number; amountWan?: number } {
  const [volume, amount, low, high] = [row.vol, row.amount, row.low, row.high].map(parseNumber);
  if (volume === undefined || amount === undefined) return {};
  if (volume === 0) return { shares: 0, amountWan: 0 };
  const readings = [
    { shares: volume, yuan: amount },
    { shares: volume * SHARES_PER_LOT, yuan: convertUnit(amount, '千元', '元') },
  ];
  const match = low === undefined || high === undefined ? undefined : readings.find(({ shares, yuan }) => (
    yuan / shares >= low * (1 - RANGE_TOLERANCE) && yuan / shares <= high * (1 + RANGE_TOLERANCE)
  ));
  return match ? { shares: Math.round(match.shares), amountWan: convertUnit(match.yuan, '元', '万元') } : {};
}

/** No convertible bond is smaller than a million yuan. Read as 亿元, the same figure would be a million times too large. */
const SMALLEST_ISSUE_YUAN = 1e6;

/**
 * cb_issue documents its amounts in 元, but every row of its published sample is
 * in 亿元 (110072.SH: 33.7). The two readings are eight digits apart, so the size
 * of the figure settles it. Returns 亿元.
 */
export function normalizeIssueSize(value: unknown): number | undefined {
  const size = parseNumber(value);
  return size === undefined || Math.abs(size) < SMALLEST_ISSUE_YUAN ? size : convertUnit(size, '元', '亿元');
}
