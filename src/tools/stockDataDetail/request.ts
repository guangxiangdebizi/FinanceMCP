/** The part of stock_data that every source shares: checked arguments, default range, history for the factors. */
import { planFactors, type FactorPlan } from '../../factors/request.js';
import { fieldsOf } from '../../factors/compile.js';
import { FormulaError } from '../../factors/syntax.js';
import { addMonths, marketToday, periodOf, startWithHistory } from '../../quotes/sessions.js';
import { ADJUSTMENTS, type Adjustment, type BarRequest, type Timeframe } from '../../quotes/types.js';
import { failed, invalidInput } from '../../utils/failure.js';
import {
  STOCK_MARKET_TYPES, normalizeEnumInput, normalizeFinancialCode, normalizeOptionalDate, normalizeOptionalEnumInput, normalizeOptionalIndicatorList,
} from '../../utils/inputValidation.js';

export type StockDataArgs = {
  code: string;
  market_type: string;
  start_date?: string;
  end_date?: string;
  indicators?: string;
  timeframe?: string;
  adjust?: string;
};

export function toStockDataArgs(args: Readonly<Record<string, any>>): StockDataArgs {
  const text = (name: string) => (args?.[name] ? String(args[name]) : undefined);
  return {
    code: String(args?.code),
    market_type: String(args?.market_type),
    start_date: text('start_date'),
    end_date: text('end_date'),
    indicators: text('indicators'),
    timeframe: text('timeframe'),
    adjust: text('adjust'),
  };
}

export const EMPTY_PLAN: FactorPlan = { items: [], bars: 0 };

/** A mistake in the list of indicators is the caller's to correct, so the message goes back as it is. */
export function planIndicators(value: unknown): FactorPlan {
  const text = normalizeOptionalIndicatorList(value);
  if (!text) return EMPTY_PLAN;
  try {
    return planFactors(text);
  } catch (error) {
    if (error instanceof FormulaError) throw invalidInput(error.message);
    throw error;
  }
}

/** A default that shows a readable number of bars: a month of days, half a year of weeks, two years of months. */
const DEFAULT_MONTHS: Readonly<Partial<Record<Timeframe, number>>> = { daily: 1, weekly: 6, monthly: 24 };

export function dateRange(range: { start_date?: string; end_date?: string }, market: string, timeframe: Timeframe = 'daily'): { start: string; end: string } {
  const end = normalizeOptionalDate(range.end_date, 'end_date') ?? marketToday(market);
  const start = normalizeOptionalDate(range.start_date, 'start_date') ?? addMonths(end, -(DEFAULT_MONTHS[timeframe] ?? 1));
  if (start > end) throw invalidInput(`start_date（${start}）不能晚于 end_date（${end}）`);
  return { start, end };
}

/** Moves the start back far enough for the factors, and to the first day of a week or month. */
export function withHistory(request: Omit<BarRequest, 'fields'>, plan: FactorPlan): BarRequest {
  const { market, timeframe } = request;
  const whole = timeframe === 'weekly' || timeframe === 'monthly' ? periodOf(request.start, timeframe) : request.start;
  return {
    ...request,
    start: plan.bars > 1 ? startWithHistory(whole, plan.bars - 1, market, timeframe) : whole,
    fields: fieldsOf(plan.items.flatMap(item => item.columns.map(column => column.node))),
  };
}

export interface PreparedQuotes {
  readonly plan: FactorPlan;
  /** What to fetch, including the history. */
  readonly request: BarRequest;
  /** First day to show. */
  readonly start: string;
}

export function prepareStockDataRequest(input: StockDataArgs): PreparedQuotes {
  const market = normalizeEnumInput(input.market_type, STOCK_MARKET_TYPES, 'market_type');
  const code = normalizeFinancialCode(input.code, { allowSlash: market === 'crypto' });
  const timeframe = normalizeOptionalEnumInput(input.timeframe, ['daily', 'weekly', 'monthly'] as const, 'timeframe') ?? 'daily';
  const adjust: Adjustment | undefined = normalizeOptionalEnumInput(input.adjust, ADJUSTMENTS, 'adjust');
  const { start, end } = dateRange(input, market, timeframe);
  const plan = planIndicators(input.indicators);
  const request = withHistory({ code, market, timeframe, start, end, adjust }, plan);
  return { plan, start, request: market === 'cn' && timeframe === 'daily' ? { ...request, displayStart: start } : request };
}

export function stockDataFailure(error: unknown) {
  return failed(error, { content: [{ type: 'text', text: '# 获取行情失败\n\n请检查代码、市场类型和日期。' }] });
}
