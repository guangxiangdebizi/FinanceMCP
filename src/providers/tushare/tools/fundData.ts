import { recordResult } from '../../../toolResult.js';
import { failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { parseNumber } from '../../../utils/units.js';
import { callTushare, incompleteNotice, type TushareResult, type TushareRow } from '../client.js';
import { shanghaiToday } from '../dates.js';
import { column, fixed, grouped, precise, reasonOf, record, shortMoney, shortShares, table, yuanInWan, type Column } from '../display.js';
import { shown } from '../figures.js';
import { groupBy, newestFirst } from '../rows.js';

type Args = {
  ts_code?: string;
  data_type: string;
  start_date?: string;
  end_date?: string;
  period?: string;
  trade_date?: string;
  name?: string;
  year?: string;
  quarter?: string;
};

/** The arguments after validation. */
type Query = Readonly<Omit<Args, 'data_type' | 'trade_date'>>;
type Params = Record<string, string | undefined>;

interface FundInterface {
  readonly title: string;
  readonly api: string;
  readonly fields: string;
  readonly params?: (query: Query) => Params;
  /** The interface, or common sense, demands one of these arguments. */
  readonly oneOf?: ReadonlyArray<'ts_code' | 'period'>;
  /**
   * Records of many years: the upstream parameter for a single day or report period.
   * Without one a range applies, and its default start is 1 January of the year before the end.
   */
  readonly series?: 'nav_date' | 'period' | 'trade_date';
  /** Filters the interface does not offer. */
  readonly wanted?: (row: TushareRow, query: Query) => boolean;
  /** At most a few thousand rows, so all of them are fetched even without a code. */
  readonly completeList?: true;
  readonly format: (rows: readonly TushareRow[], query: Query) => string | Promise<string>;
  readonly dateField?: string;
}

const code = ({ ts_code }: Query): Params => ({ ts_code });

/** Parameters, their meaning and all units come from the interface pages at https://tushare.pro/document/2 */
const INTERFACES: Readonly<Record<string, FundInterface>> = {
  basic: {
    title: '基金基本信息', api: 'fund_basic', oneOf: ['ts_code'], format: formatBasic,
    fields: 'ts_code,name,management,custodian,fund_type,found_date,due_date,list_date,issue_date,delist_date,issue_amount,m_fee,c_fee,duration_year,p_value,min_amount,exp_return,benchmark,status,invest_type,type,trustee,purc_startdate,redm_startdate,market',
    // Left out, market means E: funds outside the exchange would never be found
    params: query => ({ ...code(query), market: /\.OF$/.test(query.ts_code ?? '') ? 'O' : 'E' }),
  },
  manager: {
    title: '基金经理', api: 'fund_manager', params: code, format: formatManagers, dateField: 'ann_date',
    fields: 'ts_code,ann_date,name,gender,birth_year,edu,nationality,begin_date,end_date,resume',
  },
  nav: {
    title: '基金净值', api: 'fund_nav', oneOf: ['ts_code', 'period'], series: 'nav_date', format: formatNav, dateField: 'nav_date',
    fields: 'ts_code,ann_date,nav_date,unit_nav,accum_nav,accum_div,net_asset,total_netasset,adj_nav',
  },
  dividend: {
    title: '基金分红', api: 'fund_div', oneOf: ['ts_code'], params: code, format: formatDividends, dateField: 'ann_date',
    fields: 'ts_code,ann_date,imp_anndate,base_date,div_proc,record_date,ex_date,pay_date,earpay_date,net_ex_date,div_cash,base_unit,ear_distr,ear_amount,account_date,base_year',
    wanted: ({ ann_date: announced }, { start_date: start, end_date: end }) => !announced || ((!start || announced >= start) && (!end || announced <= end)),
  },
  portfolio: {
    title: '基金持仓', api: 'fund_portfolio', oneOf: ['ts_code', 'period'], series: 'period', format: formatPortfolio, dateField: 'end_date',
    fields: 'ts_code,ann_date,end_date,symbol,mkv,amount,stk_mkv_ratio,stk_float_ratio',
  },
  company: {
    title: '基金管理人列表', api: 'fund_company', completeList: true, format: formatCompanies,
    fields: 'name,shortname,province,city,website,chairman,manager,reg_capital,setup_date,end_date,employees',
    wanted: (row, { name }) => !name || [row.name, row.shortname].some(text => String(text ?? '').includes(name)),
  },
  adjustment: {
    title: 'ETF/基金复权因子', api: 'fund_adj', fields: 'ts_code,trade_date,adj_factor', series: 'trade_date', format: formatAdjustment,
  },
  sales_volume: {
    title: '销售机构公募基金保有规模', api: 'fund_sales_vol', fields: 'year,quarter,inst_name,fund_scale,scale,rank', completeList: true, format: formatSales,
    params: ({ name, year, quarter }) => ({ name, year, quarter }),
  },
  factor: {
    title: '场内基金专业技术因子', api: 'fund_factor_pro', series: 'trade_date', format: formatFactors,
    fields: 'ts_code,trade_date,close,pct_change,vol,ma_bfq_5,ma_bfq_10,ma_bfq_20,ma_bfq_60,macd_dif_bfq,macd_dea_bfq,macd_bfq,kdj_k_bfq,kdj_d_bfq,kdj_bfq,rsi_bfq_6,rsi_bfq_12,rsi_bfq_24,boll_upper_bfq,boll_mid_bfq,boll_lower_bfq',
  },
};
const OVERVIEW = ['basic', 'manager', 'nav', 'dividend', 'portfolio'];

const ARGUMENT_HINTS = { ts_code: 'ts_code（基金代码），如 510300.SH 或 001753.OF', period: 'period（日期，YYYYMMDD）' };

/** The official sample writes Q1 (https://tushare.pro/document/2?doc_id=266). */
function quarterOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const digit = /^Q?([1-4])$/i.exec(value)?.[1];
  if (!digit) throw invalidInput('quarter 应为 1 到 4，或 Q1 到 Q4');
  return `Q${digit}`;
}

function queryOf(args: Args, types: readonly string[]): Query {
  const query = {
    ts_code: args.ts_code?.trim().toUpperCase() || undefined,
    // Callers use both names for "this one day"
    period: normalizeOptionalDate(args.period, 'period') ?? normalizeOptionalDate(args.trade_date, 'trade_date'),
    start_date: normalizeOptionalDate(args.start_date, 'start_date'),
    end_date: normalizeOptionalDate(args.end_date, 'end_date'),
    name: args.name?.trim() || undefined,
    year: args.year,
    quarter: quarterOf(args.quarter),
  };
  for (const type of types) {
    const { title, oneOf } = INTERFACES[type];
    if (oneOf && !oneOf.some(argument => query[argument])) {
      throw invalidInput(`查询${title}需要 ${oneOf.map(argument => ARGUMENT_HINTS[argument]).join(' 或 ')}`);
    }
  }
  return query;
}

const isOpen = ({ start_date, period }: Query) => !start_date && !period;
const defaultStart = ({ end_date }: Query) => `${Number((end_date ?? shanghaiToday()).slice(0, 4)) - 1}0101`;

function seriesParams(day: NonNullable<FundInterface['series']>, query: Query): Params {
  return query.period
    ? { ...code(query), [day]: query.period }
    : { ...code(query), start_date: query.start_date ?? defaultStart(query), end_date: query.end_date };
}

async function fetchRows(source: FundInterface, query: Query): Promise<TushareResult> {
  const params = source.series ? seriesParams(source.series, query) : source.params?.(query) ?? {};
  // Without a code the answer can be every fund, so one page is taken and the rest disclosed
  const enough = query.ts_code || source.completeList ? undefined : () => true;
  const result = await callTushare(source.api, params, source.fields, { enough });
  return { ...result, data: result.data.filter(row => source.wanted?.(row, query) ?? true) };
}

async function section(source: FundInterface, query: Query): Promise<{ text: string; hasRows: boolean }> {
  const result = await fetchRows(source, query);
  if (!result.data.length) return { text: '没有符合条件的记录。\n', hasRows: false };
  const text = `数据条数: ${result.data.length}\n\n${incompleteNotice(result, source.dateField)}${await source.format(result.data, query)}`;
  return { text, hasRows: true };
}

export const fundData = {
  async run(args: Args) {
    try {
      console.log('基金数据查询参数:', args);
      const types = args.data_type === 'all' ? OVERVIEW : [args.data_type];
      if (!types.every(type => Object.hasOwn(INTERFACES, type))) throw invalidInput(`data_type 应为 ${Object.keys(INTERFACES).join('、')}、all 之一`);
      const query = queryOf(args, types);

      let body = '';
      let hasRows = false;
      let failure: unknown;
      for (const type of types) {
        const source = INTERFACES[type];
        body += `# ${source.title}\n`;
        try {
          const part = await section(source, query);
          body += part.text;
          hasRows ||= part.hasRows;
        } catch (error) {
          console.warn(`获取${source.title}失败:`, error);
          failure ??= error;
          body += `⚠️ 本部分未取得：${reasonOf(error)}。其余部分不受影响。\n`;
        }
        body += '\n';
      }
      if (failure && !hasRows) throw failure;

      const series = types.filter(type => INTERFACES[type].series).map(type => INTERFACES[type].title);
      const note = series.length && isOpen(query) ? `> 未指定起始日期，${series.join('、')}默认从 ${defaultStart(query)} 起。\n\n` : '';
      const target = query.ts_code ? `基金代码: ${query.ts_code}\n\n` : '';
      return recordResult(`# 基金数据查询结果\n\n${target}${note}${body}`, hasRows);
    } catch (error) {
      console.error('基金数据查询错误:', error);
      return failed(error, {
        content: [{ type: 'text', text: `查询基金数据时发生错误: ${error instanceof Error ? error.message : '未知错误'}` }],
      });
    }
  },
};

const coded = (names: Readonly<Record<string, string>>) => (value: unknown) => names[String(value)] ?? shown(value);

function entries(rows: readonly TushareRow[], unnamed: string, columns: readonly Column[]): string {
  return rows.map((row, index) => `## ${index + 1}. ${row.name || unnamed} (${shown(row.ts_code)})\n${record(columns, row)}\n`).join('');
}

function formatBasic(rows: readonly TushareRow[]): string {
  return entries(rows, '未知基金', [
    column('管理人', 'management'),
    column('托管人', 'custodian'),
    column('受托人', 'trustee'),
    column('投资类型', 'fund_type'),
    column('投资风格', 'invest_type'),
    column('基金类型', 'type'),
    column('业绩比较基准', 'benchmark'),
    column('存续状态', 'status', coded({ D: '摘牌/已到期', I: '发行', L: '已上市/存续中' })),
    column('市场', 'market', coded({ E: '场内', O: '场外' })),
    column('成立日期', 'found_date'),
    column('发行日期', 'issue_date'),
    column('上市时间', 'list_date'),
    column('到期日期', 'due_date'),
    column('退市日期', 'delist_date'),
    column('日常申购起始日', 'purc_startdate'),
    column('日常赎回起始日', 'redm_startdate'),
    column('发行份额(亿份)', 'issue_amount', grouped),
    column('存续期', 'duration_year'),
    column('面值', 'p_value'),
    column('起点金额(万元)', 'min_amount'),
    column('管理费', 'm_fee', value => fixed(value, 2, '%')),
    column('托管费', 'c_fee', value => fixed(value, 2, '%')),
    column('预期收益率', 'exp_return'),
  ]);
}

function formatManagers(rows: readonly TushareRow[]): string {
  return entries(rows, '未知经理', [
    column('性别', 'gender', coded({ M: '男', F: '女' })),
    column('出生年份', 'birth_year'),
    column('学历', 'edu'),
    column('国籍', 'nationality'),
    column('任职日期', 'begin_date'),
    column('离任日期', 'end_date', value => (value ? shown(value) : '在任')),
    column('公告日期', 'ann_date'),
    column('简历', 'resume'),
  ]);
}

/** 份额来自另一个接口，只有场内基金有。取不到时净值照给，并写明缺什么。 */
async function sharesByDay(query: Query): Promise<{ shares: ReadonlyMap<string, unknown>; note: string }> {
  if (!query.ts_code) return { shares: new Map(), note: '' };
  try {
    const { data } = await callTushare('fund_share', seriesParams('trade_date', query), 'ts_code,trade_date,fd_share');
    return { shares: new Map(data.map(row => [String(row.trade_date), row.fd_share])), note: data.length ? '' : '\n接口没有这段时间的基金份额。\n' };
  } catch (error) {
    console.warn('获取基金份额数据失败，继续返回净值:', error);
    return { shares: new Map(), note: `\n⚠️ 基金份额未取得：${reasonOf(error)}。\n` };
  }
}

async function formatNav(rows: readonly TushareRow[], query: Query): Promise<string> {
  const { shares, note } = await sharesByDay(query);
  return table([
    column('净值日期', 'nav_date'),
    ...(query.ts_code ? [] : [column('基金代码', 'ts_code')]),
    column('单位净值', 'unit_nav', precise),
    column('累计净值', 'accum_nav', precise),
    column('复权净值', 'adj_nav', precise),
    column('累计分红', 'accum_div', precise),
    column('资产净值(元)', 'net_asset', shortMoney),
    column('合计资产净值(元)', 'total_netasset', shortMoney),
    ...(shares.size ? [{ title: '基金份额(万份)', cell: (row: TushareRow) => grouped(shares.get(String(row.nav_date))) }] : []),
    column('公告日期', 'ann_date'),
  ], newestFirst(rows, 'nav_date')) + note;
}

function formatDividends(rows: readonly TushareRow[]): string {
  return table([
    column('公告日期', 'ann_date'),
    column('分红方案', 'div_proc'),
    column('每份派息(元)', 'div_cash', precise),
    column('基准日期', 'base_date'),
    column('份额基准年度', 'base_year'),
    column('权益登记日', 'record_date'),
    column('除息日', 'ex_date'),
    column('净值除权日', 'net_ex_date'),
    column('派息日', 'pay_date'),
    column('收益支付日', 'earpay_date'),
    column('红利再投资到账日', 'account_date'),
    column('实施公告日', 'imp_anndate'),
    column('基准份额(万份)', 'base_unit', grouped),
    column('可分配收益(元)', 'ear_distr', shortMoney),
    column('收益分配金额(元)', 'ear_amount', shortMoney),
  ], newestFirst(rows, 'ann_date'));
}

const HOLDINGS_SHOWN = 20;

/**
 * 同一报告期分两次公告：季报给前十大，半年报、年报补上其余持仓。
 * 所以按报告期合并，同一只股票取最近一次公告，再统一排名。
 */
function formatPortfolio(rows: readonly TushareRow[]): string {
  const periods = groupBy(newestFirst(rows, 'end_date'), row => `${shown(row.end_date)}|${row.ts_code}`);
  return [...periods.values()].map(items => {
    const latest = [...groupBy(newestFirst(items, 'ann_date'), row => String(row.symbol)).values()].map(([row]) => row);
    const ranked = latest.sort((a, b) => (parseNumber(b.mkv) ?? -1) - (parseNumber(a.mkv) ?? -1));
    const announced = [...new Set(items.map(row => shown(row.ann_date)))].sort().join('、');
    return `## 📊 报告期: ${shown(items[0].end_date)}  (基金: ${shown(items[0].ts_code)}，公告日期: ${announced})\n`
      + `持仓股票数量: ${ranked.length}只\n\n${table([
        column('股票代码', 'symbol'),
        column('持有市值(万元)', 'mkv', yuanInWan),
        column('持有数量(股)', 'amount', shortShares),
        column('占股票市值比(%)', 'stk_mkv_ratio', ratio => fixed(ratio, 2)),
        column('占流通股本比(%)', 'stk_float_ratio', ratio => fixed(ratio, 2)),
      ], ranked.slice(0, HOLDINGS_SHOWN))}`
      + (ranked.length > HOLDINGS_SHOWN ? `\n仅显示前${HOLDINGS_SHOWN}大重仓股，共持有${ranked.length}只股票。\n` : '')
      + '\n---\n\n';
  }).join('');
}

function formatCompanies(rows: readonly TushareRow[]): string {
  return table([
    column('管理人', 'name'),
    column('简称', 'shortname'),
    { title: '地区', cell: row => shown([row.province, row.city].filter(Boolean).join('/')) },
    column('法人代表', 'chairman'),
    column('总经理', 'manager'),
    // 官方没有写注册资本的单位（doc_id=118），原样列出
    column('注册资本(单位未注明)', 'reg_capital', grouped),
    column('成立日期', 'setup_date'),
    column('终止日期', 'end_date', value => (value ? shown(value) : '存续')),
    column('员工数', 'employees'),
    column('网站', 'website'),
  ], rows);
}

function formatAdjustment(rows: readonly TushareRow[]): string {
  return table([column('交易日期', 'trade_date'), column('基金代码', 'ts_code'), column('复权因子', 'adj_factor', precise)], newestFirst(rows));
}

function formatSales(rows: readonly TushareRow[]): string {
  const period = (row: TushareRow) => `${row.year ?? ''}${row.quarter ?? ''}`;
  const sorted = [...rows].sort((a, b) => period(b).localeCompare(period(a)) || (parseNumber(a.rank) ?? Infinity) - (parseNumber(b.rank) ?? Infinity));
  return table([
    column('年度', 'year'),
    column('季度', 'quarter'),
    column('排名', 'rank'),
    column('机构', 'inst_name'),
    column('股票+混合基金保有规模(亿元)', 'fund_scale', value => fixed(value, 2)),
    column('非货基金保有规模(亿元)', 'scale', value => fixed(value, 2)),
  ], sorted);
}

function formatFactors(rows: readonly TushareRow[]): string {
  return table([
    column('日期', 'trade_date'),
    column('代码', 'ts_code'),
    column('收盘', 'close', precise),
    column('涨跌幅%', 'pct_change', value => fixed(value, 2)),
    column('成交量(手)', 'vol', grouped),
    column('MA5', 'ma_bfq_5', precise),
    column('MA10', 'ma_bfq_10', precise),
    column('MA20', 'ma_bfq_20', precise),
    column('MA60', 'ma_bfq_60', precise),
    column('DIF', 'macd_dif_bfq', precise),
    column('DEA', 'macd_dea_bfq', precise),
    column('MACD', 'macd_bfq', precise),
    column('KDJ-K', 'kdj_k_bfq', value => fixed(value, 2)),
    column('KDJ-D', 'kdj_d_bfq', value => fixed(value, 2)),
    column('KDJ(kdj_bfq)', 'kdj_bfq', value => fixed(value, 2)),
    column('RSI6', 'rsi_bfq_6', value => fixed(value, 2)),
    column('RSI12', 'rsi_bfq_12', value => fixed(value, 2)),
    column('RSI24', 'rsi_bfq_24', value => fixed(value, 2)),
    column('BOLL上轨', 'boll_upper_bfq', precise),
    column('BOLL中轨', 'boll_mid_bfq', precise),
    column('BOLL下轨', 'boll_lower_bfq', precise),
  ], newestFirst(rows));
}
