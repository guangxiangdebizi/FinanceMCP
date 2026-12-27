import { isIsoDay } from './time.js';

/** Source symbols are not stable keys. A listing can change symbol or move between venues. */
export interface Listing {
  readonly issuer: string;
  readonly security: string;
  readonly listing: string;
  readonly market: string;
  readonly symbol: string;
  readonly from: string;
  readonly through?: string;
}

export function resolveListing(records: readonly Listing[], symbol: string, day: string, market?: string) {
  if (!isIsoDay(day)) throw new RangeError('查询日期必须为 YYYY-MM-DD');
  const matches = new Map<string, Listing>();
  for (const row of records) {
    if (!isIsoDay(row.from) || (row.through !== undefined && (!isIsoDay(row.through) || row.through < row.from))) {
      throw new RangeError('上市记录的有效日期区间无效');
    }
    if (row.symbol !== symbol || (market !== undefined && row.market !== market)) continue;
    if (row.from > day || (row.through !== undefined && row.through < day)) continue;
    const key = JSON.stringify([row.issuer, row.security, row.listing, row.market]);
    const prior = matches.get(key);
    if (!prior || row.from > prior.from || (row.from === prior.from && (row.through ?? '') > (prior.through ?? ''))) {
      matches.set(key, row);
    }
  }
  const keys = [...matches.keys()].sort();
  return {
    status: keys.length === 0 ? 'uncovered' : keys.length === 1 ? 'resolved' : 'ambiguous',
    candidates: keys.map(key => matches.get(key)!),
  };
}
