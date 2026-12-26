/** The part of stock_data_minutes that every source shares: time, frequency and market checked and normalised. */
import type { FactorPlan } from '../../factors/request.js';
import { barsPerDay, daysBetween, localTime, sessionOf } from '../../quotes/sessions.js';
import type { BarRequest, Timeframe } from '../../quotes/types.js';
import { failed, invalidInput } from '../../utils/failure.js';
import { normalizeEnumInput, normalizeFinancialCode } from '../../utils/inputValidation.js';
import { planIndicators, withHistory } from './request.js';

export type StockDataMinutesArgs = {
  code: string;
  market_type: string;
  start_datetime: string;
  end_datetime: string;
  freq: string;
  indicators?: string;
};

export function toStockDataMinutesArgs(args: Readonly<Record<string, any>>): StockDataMinutesArgs {
  return {
    code: String(args?.code),
    market_type: String(args?.market_type),
    start_datetime: String(args?.start_datetime),
    end_datetime: String(args?.end_datetime),
    freq: String(args?.freq),
    indicators: args?.indicators ? String(args.indicators) : undefined,
  };
}

const TIME = /^(\d{4})[-/.]?(\d{1,2})[-/.]?(\d{1,2})(?:[T\s]*(\d{1,2}):?(\d{2})(?::?(\d{2}))?(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * YYYYMMDDHHmmss on the market's own clock. A time with an offset is converted, one without is taken as
 * market time. A date alone means the whole day.
 */
export function marketTime(text: string, market: string, edge: 'start' | 'end'): string {
  const field = `${edge}_datetime`;
  const [, year, month, day, hour, minute, second, offset] = TIME.exec(text.trim()) ?? [];
  const wholeDay = edge === 'start' ? ['0', '0', '0'] : ['23', '59', '59'];
  const parts = [year, month, day, ...(hour === undefined ? wholeDay : [hour, minute, second ?? '0'])];
  const [y, mo, d, h, mi, s] = parts.map(Number);
  const time = Date.UTC(y, mo - 1, d, h, mi, s);
  const written = parts.map(part => String(part).padStart(2, '0')).join('');
  // Date.UTC turns 30 February into 2 March, so the result has to read back the same.
  if (!year || localTime('UTC', Number.isNaN(time) ? 0 : time) !== written) {
    throw invalidInput(`${field} 不是有效的时间，格式如 2026-01-05 09:30:00 或 20260105093000`);
  }
  if (!offset) return written;
  const [sign, hours, minutes] = /^z$/i.test(offset) ? ['+', 0, 0] : [offset[0], Number(offset.slice(1, 3)), Number(offset.slice(-2))];
  return localTime(sessionOf(market).zone, time - (sign === '-' ? -1 : 1) * (hours * 60 + minutes) * 60_000);
}

const FREQUENCIES: Readonly<Record<string, Timeframe>> = { 1: '1min', 5: '5min', 15: '15min', 30: '30min', 60: '60min' };

function frequency(value: string): Timeframe {
  const text = value.trim().toLowerCase();
  const minutes = /^(\d+)\s*(?:m|min|mins|minute|minutes|分钟)$/.exec(text)?.[1] ?? (/^1\s*(?:h|hour|小时)$/.test(text) ? '60' : '');
  const found = FREQUENCIES[minutes];
  if (!found) throw invalidInput('freq 应为 1min、5min、15min、30min 或 60min');
  return found;
}

/** A row takes about 60 characters, so more than this is over a megabyte of text that no client can use. */
const MAX_ROWS = 20_000;

function assertReadable(start: string, end: string, market: string, timeframe: Timeframe): void {
  const rows = (days: number, size: Timeframe) => days * barsPerDay(market, size);
  const days = daysBetween(start.slice(0, 8), end.slice(0, 8)) + 1;
  if (rows(days, timeframe) <= MAX_ROWS) return;
  const fits = Object.values(FREQUENCIES).find(size => rows(days, size) <= MAX_ROWS);
  throw invalidInput(`这段时间约有 ${rows(days, timeframe)} 根 ${timeframe} K线，一次最多取 ${MAX_ROWS} 根。请缩短时间${fits ? `，或改用 ${fits}` : '，或用 stock_data 取日线'}`);
}

export interface PreparedMinutes {
  readonly plan: FactorPlan;
  readonly request: BarRequest;
  /** Shown range, YYYYMMDDHHmmss on the market's clock. */
  readonly start: string;
  readonly end: string;
}

export function prepareMinutesRequest(args: StockDataMinutesArgs): PreparedMinutes {
  const market = normalizeEnumInput(args.market_type, ['cn', 'crypto'] as const, 'market_type');
  const code = normalizeFinancialCode(args.code, { allowSlash: market === 'crypto' });
  const [start, end] = [marketTime(args.start_datetime, market, 'start'), marketTime(args.end_datetime, market, 'end')];
  if (end <= start) throw invalidInput('end_datetime 要晚于 start_datetime');
  const timeframe = frequency(args.freq);
  assertReadable(start, end, market, timeframe);
  const clock = market === 'crypto' ? 'UTC' : '北京时间';
  const now = localTime(sessionOf(market).zone, Date.now());
  if (start > now) throw invalidInput(`start_datetime 还没到：现在是 ${now.replace(/(....)(..)(..)(..)(..)(..)/, '$1-$2-$3 $4:$5:$6')}（${clock}）。${market === 'crypto' ? '加密货币按 UTC 查询，也可以带时区写，如 2026-01-05T09:30:00+08:00' : ''}`);
  const plan = planIndicators(args.indicators);
  return { plan, start, end, request: withHistory({ code, market, timeframe, start: start.slice(0, 8), end: end.slice(0, 8) }, plan) };
}

export function minutesFailure(error: unknown) {
  return failed(error, { content: [{ type: 'text', text: '获取分钟K线失败' }], isError: true });
}
