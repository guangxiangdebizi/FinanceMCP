import { describeFailure, failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { parseNumber } from '../../../utils/units.js';
import { ProviderError } from '../../types.js';
import { callTushare, incompleteNotice, newestDay, newestDayComplete, type TushareResult, type TushareRow } from '../client.js';
import { shiftDate } from '../dates.js';
import { MISSING, sumOf, totalOf } from '../figures.js';
import { newestFirst } from '../rows.js';
import { resolveStockCodes } from '../stockCodeResolver.js';

type PriceSummary = {
  open_at_start?: number;
  low_min?: number;
  low_min_date?: string;
  high_max?: number;
  high_max_date?: string;
  close_at_end?: number;
};

const PRICE_FIELDS = 'trade_date,open,high,low,close,pct_chg';
const FINA_FIELDS = 'ts_code,ann_date,end_date,roe,roa,netprofit_margin,ocfps,debt_to_assets,or_yoy,assets_turn,grossprofit_margin,saleexp_to_gr,adminexp_of_gr,finaexp_of_gr,eps';

/** 权重每月公布一次，最多回看这么多天。 */
const WEIGHT_LOOKBACK_DAYS = 120;
/** 覆盖最近两个年报，窗口按报告期计算。 */
const REPORT_LOOKBACK_DAYS = 800;
const VALUATION_LOOKBACK_DAYS = 10;
/** 成分股可能有上千只，每只三个请求。分批发出，每个请求才有完整的超时时间。 */
const PARALLEL_REQUESTS = 20;

function normalizeIndexCode(input: string): string {
  const code = input.trim().toUpperCase();
  const prefixed = /^(SH|SZ)(\d+)$/.exec(code);
  return prefixed ? `${prefixed[2]}.${prefixed[1]}` : code;
}

/** Accepts YYYYMMDD and YYYY-MM-DD, as the tool definition says. */
function requireDate(value: string | undefined, field: string): string {
  const date = normalizeOptionalDate(value?.trim().replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1$2$3'), field);
  if (!date) throw invalidInput(`请填写 ${field}，格式 YYYYMMDD 或 YYYY-MM-DD`);
  return date;
}

function summarizePrices(rows: readonly TushareRow[]): PriceSummary {
  const sorted = newestFirst(rows).reverse();
  const summary: PriceSummary = {
    open_at_start: parseNumber(sorted[0]?.open),
    close_at_end: parseNumber(sorted[sorted.length - 1]?.close),
  };
  for (const row of sorted) {
    const [low, high] = [parseNumber(row.low), parseNumber(row.high)];
    if (low !== undefined && (summary.low_min === undefined || low < summary.low_min)) {
      Object.assign(summary, { low_min: low, low_min_date: String(row.trade_date) });
    }
    if (high !== undefined && (summary.high_max === undefined || high > summary.high_max)) {
      Object.assign(summary, { high_max: high, high_max_date: String(row.trade_date) });
    }
  }
  return summary;
}

/**
 * 区间涨跌幅由每日涨跌幅连乘得到。pct_chg 以除权后的昨收为基准，送转和分红不会被算成下跌；
 * 直接用首末原始价格相除则会。缺任何一天就不给结果。
 */
export function compoundReturn(rows: readonly Record<string, unknown>[]): number | null {
  if (rows.length === 0) return null;
  let growth = 1;
  for (const row of rows) {
    const change = parseNumber(row.pct_chg);
    if (change === undefined) return null;
    growth *= 1 + change / 100;
  }
  return growth - 1;
}

/** 截止日前最近一次公布的权重。接口支持日期区间，不必逐日尝试。 */
async function getLatestWeights(index_code: string, end: string) {
  const latest = newestDay(await callTushare(
    'index_weight',
    { index_code, start_date: shiftDate(end, { days: -WEIGHT_LOOKBACK_DAYS }), end_date: end },
    'index_code,con_code,trade_date,weight',
    { enough: newestDayComplete },
  ));
  const constituents = latest.data
    .map(row => ({ code: normalizeIndexCode(String(row.con_code ?? '')), weight: parseNumber(row.weight) }))
    .filter(({ code }) => code)
    .sort((a, b) => (b.weight ?? -1) - (a.weight ?? -1));
  return { date: latest.date, constituents, notice: incompleteNotice(latest) };
}

/** 截止日或之前最近一个有估值的交易日，全市场一次取回。 */
async function getLatestValuations(end: string): Promise<{ date?: string; rows: Map<string, TushareRow> }> {
  for (let days = 0; days <= VALUATION_LOOKBACK_DAYS; days++) {
    const date = shiftDate(end, { days: -days });
    const data = whole(await callTushare('daily_basic', { trade_date: date }, 'ts_code,pe_ttm,pb,dv_ratio'));
    if (data.length) return { date, rows: new Map(data.map(row => [String(row.ts_code), row])) };
  }
  return { rows: new Map() };
}

/** 截止日当天还看不到之后才公布的报告，所以先按公告日排除，再取报告期最近的一份。 */
export function reportsKnownBy<T extends Readonly<Record<string, unknown>>>(rows: readonly T[], end: string): T[] {
  const key = (row: T) => `${row.end_date}|${row.ann_date}`;
  return rows
    .filter(row => row.end_date && row.ann_date && String(row.ann_date) <= end)
    .sort((a, b) => key(b).localeCompare(key(a)));
}

async function getReports(ts_code: string, end: string): Promise<TushareRow[]> {
  // start_date 和 end_date 是报告期，不是公告日
  const params = { ts_code, start_date: shiftDate(end, { days: -REPORT_LOOKBACK_DAYS }), end_date: end };
  return reportsKnownBy(whole(await callTushare('fina_indicator', params, FINA_FIELDS)), end);
}

export function parseCashDividendPerShare(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const cashDivPerShare = Number(value);
  return Number.isFinite(cashDivPerShare) && cashDivPerShare > 0 ? cashDivPerShare : null;
}

type DividendRow = Readonly<Record<string, unknown>>;

/**
 * 每个会计年度的税前每股派息合计。同一报告期有多条进度记录，只取最后一条有派息的公告。
 * 全部记录都是 0 才算不派息，那是结果，不是缺失。
 */
export function cashDividendsByYear(rows: readonly DividendRow[]): Map<string, number> {
  const latest = new Map<string, number>();
  for (const row of [...rows].sort((left, right) => String(left.ann_date ?? '').localeCompare(String(right.ann_date ?? '')))) {
    const [period, dividend] = [String(row.end_date ?? ''), parseNumber(row.cash_div_tax)];
    if (period && dividend !== undefined && (dividend > 0 || !latest.has(period))) latest.set(period, dividend);
  }
  const totals = new Map<string, number>();
  for (const [period, dividend] of latest) {
    const year = period.slice(0, 4);
    totals.set(year, (totals.get(year) ?? 0) + dividend);
  }
  return totals;
}

async function getDividendsByYear(ts_code: string, end: string): Promise<Map<string, number>> {
  // dividend 接口不支持日期区间，按代码取全部后在本地归年
  const rows = whole(await callTushare('dividend', { ts_code }, 'ts_code,ann_date,end_date,div_proc,cash_div,cash_div_tax'));
  return cashDividendsByYear(rows.filter(row => String(row.ann_date ?? '') <= end));
}

class PartialAnswer extends Error {}

/** 只取到一部分的行情会算出错误的最低价、最高价和涨跌幅，所以当作没有取到。 */
function whole({ data, truncated }: TushareResult): TushareRow[] {
  if (truncated) throw new PartialAnswer();
  return data;
}

/** 每只成分股要单独请求，部分失败时其余结果照常给出，并说明缺了什么、为什么。 */
class Gaps {
  private readonly failures = new Map<string, { count: number; reason: string }>();

  async collect<I, T>(what: string, inputs: readonly I[], request: (input: I) => Promise<T>): Promise<(T | undefined)[]> {
    const answers: (T | undefined)[] = [];
    let next = 0;
    const worker = async () => {
      while (next < inputs.length) {
        const position = next++;
        answers[position] = await request(inputs[position]).catch((error: unknown) => this.record(what, error));
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, worker));
    return answers;
  }

  private record(what: string, error: unknown): undefined {
    const reason = error instanceof PartialAnswer ? '只取到一部分' : describeFailure(error)?.reason ?? '原因未知';
    this.failures.set(what, { count: (this.failures.get(what)?.count ?? 0) + 1, reason });
  }

  notice(): string {
    if (!this.failures.size) return '';
    const parts = [...this.failures].map(([what, { count, reason }]) => `${what} ${count} 项（${reason}）`);
    return `> ⚠️ 部分数据没有取到，表中显示为 ${MISSING}：${parts.join('；')}。\n\n`;
  }
}

type Stock = {
  code: string;
  weight?: number;
  prices: PriceSummary;
  change: number | null;
  valuation?: TushareRow;
  report?: TushareRow;
  payout?: { year: string; percent: number };
};

const digits = (value: unknown, places: number) => {
  const number = parseNumber(value);
  return number === undefined ? MISSING : String(Number(number.toFixed(places)));
};
const percent = (value: number | null) => (value === null ? MISSING : `${(value * 100).toFixed(2)}%`);

const COLUMNS: ReadonlyArray<readonly [title: string, cell: (stock: Stock) => string]> = [
  ['代码', stock => stock.code],
  ['权重(%)', stock => digits(stock.weight, 4)],
  ['起始开盘', stock => digits(stock.prices.open_at_start, 4)],
  ['区间最低', stock => digits(stock.prices.low_min, 4)],
  ['区间最高', stock => digits(stock.prices.high_max, 4)],
  ['结束收盘', stock => digits(stock.prices.close_at_end, 4)],
  ['区间涨跌幅', stock => percent(stock.change)],
  ['PE(TTM)', stock => digits(stock.valuation?.pe_ttm, 4)],
  ['PB', stock => digits(stock.valuation?.pb, 4)],
  ['股息率(%)', stock => digits(stock.valuation?.dv_ratio, 2)],
  ['报告期', stock => stock.report?.end_date ?? MISSING],
  ['ROE(%)', stock => digits(stock.report?.roe, 2)],
  ['ROA(%)', stock => digits(stock.report?.roa, 2)],
  ['净利率(%)', stock => digits(stock.report?.netprofit_margin, 2)],
  ['每股经营现金流', stock => digits(stock.report?.ocfps, 4)],
  ['资产负债率(%)', stock => digits(stock.report?.debt_to_assets, 2)],
  ['营收同比(%)', stock => digits(stock.report?.or_yoy, 2)],
  ['资产周转率', stock => digits(stock.report?.assets_turn, 3)],
  ['毛利率(%)', stock => digits(stock.report?.grossprofit_margin, 2)],
  ['三费比率(%)', stock => digits(totalOf([stock.report?.saleexp_to_gr, stock.report?.adminexp_of_gr, stock.report?.finaexp_of_gr]), 2)],
  ['现金分红率(%)', stock => digits(stock.payout?.percent, 2)],
  ['分红年度', stock => stock.payout?.year ?? MISSING],
];

/** 现金分红率 = 同一会计年度的税前每股派息合计 / 该年度每股收益 */
function payoutOf(reports: readonly TushareRow[], dividends?: ReadonlyMap<string, number>): Stock['payout'] {
  const annual = reports.find(row => String(row.end_date).endsWith('1231') && parseNumber(row.eps) !== undefined);
  if (!annual) return undefined;
  const year = String(annual.end_date).slice(0, 4);
  const [dividend, eps] = [dividends?.get(year), parseNumber(annual.eps)!];
  return dividend === undefined || eps <= 0 ? undefined : { year, percent: (dividend / eps) * 100 };
}

export const csiIndexConstituents = {
  async run(args: { index_code?: string; start_date?: string; end_date?: string }) {
    try {
      const index = normalizeIndexCode(args.index_code ?? '');
      if (!index) throw invalidInput('请填写 index_code，如 000300.SH');
      const start = requireDate(args.start_date, 'start_date');
      const end = requireDate(args.end_date, 'end_date');
      const range = { start_date: start, end_date: end };

      const [indexPrices, weights] = await Promise.all([
        callTushare('index_daily', { ts_code: index, ...range }, PRICE_FIELDS),
        getLatestWeights(index, end),
      ]);
      if (!weights.constituents.length) {
        // Another source may know this index, so the search goes on there.
        throw new ProviderError('empty', `${end} 之前 ${WEIGHT_LOOKBACK_DAYS} 天没有 ${index} 的成分权重`);
      }

      const { constituents } = weights;
      const codes = constituents.map(({ code }) => code);
      const gaps = new Gaps();
      const [[valuations], prices, reports, dividends] = await Promise.all([
        gaps.collect('估值', [end], getLatestValuations),
        gaps.collect('行情', codes, async code => whole(await callTushare('daily', { ts_code: code, ...range }, PRICE_FIELDS))),
        gaps.collect('财务指标', codes, code => getReports(code, end)),
        gaps.collect('分红', codes, code => getDividendsByYear(code, end)),
      ]);

      const stocks: Stock[] = constituents.map(({ code, weight }, position) => {
        const rows = prices[position] ?? [];
        const known = reports[position] ?? [];
        return {
          code, weight,
          prices: summarizePrices(rows),
          change: compoundReturn(rows),
          valuation: valuations?.rows.get(code),
          report: known[0],
          payout: payoutOf(known, dividends[position]),
        };
      });

      const summary = summarizePrices(indexPrices.data);
      let out = `# ${index} 指数区间与成分股摘要\n\n` +
        `仅支持中证指数公司(CSI)指数。查询区间: ${start} - ${end}\n\n${incompleteNotice(indexPrices)}` +
        `## 指数价格摘要\n` +
        `- 起始开盘: ${digits(summary.open_at_start, 4)}\n` +
        `- 区间最低: ${digits(summary.low_min, 4)} (${summary.low_min_date ?? MISSING})\n` +
        `- 区间最高: ${digits(summary.high_max, 4)} (${summary.high_max_date ?? MISSING})\n` +
        `- 结束收盘: ${digits(summary.close_at_end, 4)}\n` +
        `- 区间涨跌幅: ${percent(compoundReturn(indexPrices.data))}\n\n` +
        `## 成分股列表（按权重降序）\n\n` +
        `- 权重日期: ${weights.date}，共 ${constituents.length} 只，权重合计 ${digits(sumOf(constituents.map(item => item.weight)), 2)}%\n` +
        `- 估值日期: ${valuations?.date ?? MISSING}（PE、PB、股息率）\n` +
        `- 财务指标取截止日前已公布的最近一期，每只股票的报告期可能不同。一季报、半年报、三季报是年初至今的数值，不能和年报直接比较。\n` +
        `- 价格未复权，区间涨跌幅已剔除除权影响。\n\n` +
        weights.notice + gaps.notice();

      out += `| ${COLUMNS.map(([title]) => title).join(' | ')} |\n|${COLUMNS.map(() => '-----').join('|')}|\n`;
      for (const stock of stocks) out += `| ${COLUMNS.map(([, cell]) => cell(stock)).join(' | ')} |\n`;

      return { content: [{ type: 'text', text: out + await resolveStockCodes(codes) }] };
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      return failed(error, {
        content: [{ type: 'text', text: `❌ CSI指数成分摘要查询失败: ${error instanceof Error ? error.message : String(error)}` }],
        isError: true
      });
    }
  }
};
