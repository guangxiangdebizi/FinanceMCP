/** When markets trade, as far as bars need it. */
import type { Timeframe } from './types.js';

interface Session {
  readonly zone: string;
  /** Local time after which the day's bar no longer changes. */
  readonly close: string;
  readonly minutes: number;
  /** Trading days in a year, the convention for annualising. */
  readonly days: number;
  /** Shares in one 手. Hong Kong's board lots differ by company, elsewhere there are none. */
  readonly lot: number;
}

const MAINLAND: Session = { zone: 'Asia/Shanghai', close: '15:30', minutes: 240, days: 252, lot: 100 };
const SESSIONS: Readonly<Record<string, Session>> = {
  futures: { ...MAINLAND, lot: 1 },
  options: { ...MAINLAND, lot: 1 },
  convertible_bond: { ...MAINLAND, lot: 10 },
  hk: { zone: 'Asia/Hong_Kong', close: '16:10', minutes: 330, days: 252, lot: 1 },
  us: { zone: 'America/New_York', close: '16:00', minutes: 390, days: 252, lot: 1 },
  fx: { zone: 'America/New_York', close: '17:00', minutes: 1440, days: 260, lot: 1 },
  crypto: { zone: 'UTC', close: '24:00', minutes: 1440, days: 365, lot: 1 },
};

export function sessionOf(market: string): Session {
  return SESSIONS[market] ?? MAINLAND;
}

const BAR_MINUTES: Readonly<Partial<Record<Timeframe, number>>> = { '1min': 1, '5min': 5, '15min': 15, '30min': 30, '60min': 60 };

export const isIntraday = (timeframe: Timeframe) => timeframe in BAR_MINUTES;

export function barsPerDay(market: string, timeframe: Timeframe): number {
  return Math.ceil(sessionOf(market).minutes / (BAR_MINUTES[timeframe] ?? sessionOf(market).minutes));
}

export function barsPerYear(market: string, timeframe: Timeframe): number {
  if (timeframe === 'weekly') return 52;
  if (timeframe === 'monthly') return 12;
  return sessionOf(market).days * barsPerDay(market, timeframe);
}

/** YYYYMMDDHHmmss on the clock of the given zone. */
export function localTime(zone: string, now: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find(item => item.type === type)!.value;
  return ['year', 'month', 'day', 'hour', 'minute', 'second'].map(part).join('');
}

export function marketToday(market: string, now = Date.now()): string {
  return localTime(sessionOf(market).zone, now).slice(0, 8);
}

/** Whether the daily bar of this date can still change. */
export function isOpenDay(market: string, date: string, now = Date.now()): boolean {
  const { zone, close } = sessionOf(market);
  const local = localTime(zone, now);
  return date > local.slice(0, 8) || (date === local.slice(0, 8) && local.slice(8, 12) < close.replace(':', ''));
}

const toUtc = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)));
const DAY = 86_400_000;

export function addDays(date: string, days: number): string {
  return new Date(toUtc(date) + days * DAY).toISOString().slice(0, 10).replaceAll('-', '');
}

/** One month before 31 March is the last day of February, not 3 March. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = [date.slice(0, 4), date.slice(4, 6), date.slice(6, 8)].map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))).toISOString().slice(0, 10).replaceAll('-', '');
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY);
}

/** Calendar days per bar, with room for weekends and holidays, plus a margin for the long ones. */
function calendarDays(bars: number, market: string, timeframe: Timeframe): number {
  if (timeframe === 'weekly') return Math.ceil(bars * 7.3) + 21;
  if (timeframe === 'monthly') return bars * 31 + 31;
  const days = Math.ceil(bars / barsPerDay(market, timeframe));
  return market === 'crypto' ? days + 1 : Math.ceil(days * 1.5) + 15;
}

/** Moves a date back far enough to contain `bars` more bars. */
export function startWithHistory(start: string, bars: number, market: string, timeframe: Timeframe): string {
  return addDays(start, -calendarDays(bars, market, timeframe));
}

/** Monday of the week, or the first of the month: bars with the same key belong together. */
export function periodOf(date: string, timeframe: 'weekly' | 'monthly'): string {
  if (timeframe === 'monthly') return `${date.slice(0, 6)}01`;
  return addDays(date, -((new Date(toUtc(date)).getUTCDay() + 6) % 7));
}

/** Last calendar day of the period that starts on the given day. */
export function periodEnd(start: string, timeframe: 'weekly' | 'monthly'): string {
  if (timeframe === 'weekly') return addDays(start, 6);
  return addDays(`${addDays(start, 31).slice(0, 6)}01`, -1);
}
