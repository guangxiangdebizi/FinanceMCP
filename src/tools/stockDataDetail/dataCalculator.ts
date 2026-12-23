export type Timeframe = 'daily' | 'weekly' | 'monthly';

/** Calendar days per bar, with room for weekends and holidays, plus a margin for the long ones. */
const CALENDAR_DAYS: Readonly<Record<Timeframe, { perBar: number; margin: number }>> = {
  daily: { perBar: 1.5, margin: 15 },
  weekly: { perBar: 7.3, margin: 21 },
  monthly: { perBar: 31, margin: 31 },
};

/** Moves YYYYMMDD back far enough to contain `bars` more bars. */
export function calculateExtendedStartDate(originalStartDate: string, bars: number, timeframe: Timeframe = 'daily'): string {
  const { perBar, margin } = CALENDAR_DAYS[timeframe];
  const date = new Date(Date.UTC(
    Number(originalStartDate.slice(0, 4)), Number(originalStartDate.slice(4, 6)) - 1, Number(originalStartDate.slice(6, 8)),
  ));
  date.setUTCDate(date.getUTCDate() - Math.ceil(bars * perBar) - margin);
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}

/** 过滤数据到用户请求的时间范围。 */
export function filterDataToUserRange(data: any[], startDate: string, endDate: string): any[] {
  return data.filter(item => item.trade_date >= startDate && item.trade_date <= endDate);
}
