/** Calendar days only: a filing date cannot establish intraday availability. */
export function isIsoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function visibleOn(filed: unknown, asOf: string): boolean {
  return isIsoDay(filed) && isIsoDay(asOf) && filed <= asOf;
}
