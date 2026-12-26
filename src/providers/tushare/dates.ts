/** Dates in this source are Shanghai calendar dates written as YYYYMMDD. */

type Shift = { readonly days?: number; readonly months?: number };

export function shanghaiToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(now).replace(/-/g, '');
}

/** One month before 31 March is the last day of February, not 3 March. */
export function shiftDate(date: string, { days = 0, months = 0 }: Shift): string {
  const [year, month, day] = [date.slice(0, 4), date.slice(4, 6), date.slice(6, 8)].map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  const shifted = new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay) + days));
  return shifted.toISOString().slice(0, 10).replace(/-/g, '');
}

/**
 * Fills in the missing side of a range. The default start counts back from the
 * end that is really used. Counting from today would put it after an earlier end.
 */
export function dateWindow(
  range: { readonly start_date?: string; readonly end_date?: string },
  length: Shift,
  latest: string = shanghaiToday(),
): { start_date: string; end_date: string } {
  const end = range.end_date || latest;
  return {
    start_date: range.start_date || shiftDate(end, { days: -(length.days ?? 0), months: -(length.months ?? 0) }),
    end_date: end,
  };
}
