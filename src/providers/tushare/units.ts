import { convertUnit, parseNumber, type Unit } from '../../utils/units.js';

/** Raw unit of `amount` in each Tushare quote interface. HK and US amounts are in the local currency. */
const AMOUNT_UNITS: Readonly<Record<string, Unit>> = {
  daily: '千元',
  fund_daily: '千元',
  weekly: '元',
  monthly: '元',
  hk_daily: '元',
  us_daily: '元',
  stk_mins: '元',
  repo_daily: '万元',
  cb_daily: '万元',
  opt_daily: '万元',
  fut_daily: '万元',
};

export function formatTushareAmountWan(value: unknown, apiName: string): string {
  const amount = parseNumber(value);
  const unit = Object.hasOwn(AMOUNT_UNITS, apiName) ? AMOUNT_UNITS[apiName] : undefined;
  if (amount === undefined || !unit) return 'N/A';
  return convertUnit(amount, unit, '万元').toFixed(2);
}
