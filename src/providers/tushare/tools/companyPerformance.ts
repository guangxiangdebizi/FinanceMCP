import { readEnv } from '../../../env.js';
import { isIsoDay } from '../../../financial/time.js';
import { recordResult } from '../../../toolResult.js';
import { formatAudit } from '../../../tools/companyPerformanceDetail/auditFormatters.js';
import { BALANCE, formatAllBalance, formatBasicBalance } from '../../../tools/companyPerformanceDetail/balanceFormatters.js';
import { formatMainBusinessCombined } from '../../../tools/companyPerformanceDetail/businessFormatters.js';
import { CASHFLOW, formatBasicCashFlow, formatCashflowAll } from '../../../tools/companyPerformanceDetail/cashflowFormatters.js';
import { formatCompanyBasic } from '../../../tools/companyPerformanceDetail/companyBasicFormatters.js';
import { formatDividend } from '../../../tools/companyPerformanceDetail/dividendFormatters.js';
import { formatExpress, formatForecast } from '../../../tools/companyPerformanceDetail/forecastExpressFormatters.js';
import { formatHolderNumber, formatHolderTrade } from '../../../tools/companyPerformanceDetail/holderFormatters.js';
import { formatAllIncome, formatBasicIncome, INCOME } from '../../../tools/companyPerformanceDetail/incomeFormatters.js';
import { formatIndicators, INDICATOR_FIELDS } from '../../../tools/companyPerformanceDetail/indicatorsFormatters.js';
import { formatManagement } from '../../../tools/companyPerformanceDetail/managementFormatters.js';
import { formatDailyBasic, formatNewShares, formatStockBasic } from '../../../tools/companyPerformanceDetail/marketFormatters.js';
import { formatPledgeDetail, formatPledgeStat } from '../../../tools/companyPerformanceDetail/pledgeFormatters.js';
import { formatRepurchase } from '../../../tools/companyPerformanceDetail/repurchaseFormatters.js';
import { formatShareFloat } from '../../../tools/companyPerformanceDetail/shareFloatFormatters.js';
import { allFields, basicFields, hasStatementFigure } from '../../../tools/companyPerformanceDetail/statementTables.js';
import { formatTop10FloatHolders, formatTop10Holders } from '../../../tools/companyPerformanceDetail/top10HoldersFormatters.js';
import { failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { callTushare, incompleteNotice, type TushareResult, type TushareRow } from '../client.js';
import { dateWindow } from '../dates.js';
import { reasonOf } from '../display.js';
import { currentVersions, statementAt, type FilingCutoff } from '../versions.js';

type Args = { ts_code?: string; data_type: string; start_date?: string; end_date?: string; period?: string; as_of?: string };

interface DataType {
  readonly title: string;
  readonly api: string;
  readonly fields: string;
  readonly format: (rows: readonly TushareRow[]) => string;
  /** What start_date and end_date select. Left out where the interface knows no dates. */
  readonly range?: { readonly name: string; readonly field: string };
  /** Upstream parameter that takes `period`. */
  readonly period?: 'period' | 'enddate';
  /** The interface demands ts_code, or one of several parameters of which this tool only offers ts_code. */
  readonly codeRequired?: true;
  /** Filters the interface does not offer, applied to its answer instead. Without `period` here or above, a period does not apply. */
  readonly local?: { readonly code?: true; readonly range?: true; readonly period?: string };
  /** Upstream, end_date is one exact day. That day is sent only for the whole market; for one code the range is filtered here. */
  readonly exactDay?: true;
  /** What makes a row one report, for interfaces that also return superseded versions. */
  readonly versionOf?: readonly string[];
  readonly formalStatement?: true;
  /** Separate requests whose rows are shown together; `label` becomes the row's bz_type. */
  readonly parts?: ReadonlyArray<{ readonly label: string; readonly params: Record<string, string> }>;
  /** Asked one after the other while a single code is not found. */
  readonly fallbacks?: ReadonlyArray<Record<string, string>>;
  /** A few thousand rows at most, so all of them are fetched even without a code. */
  readonly completeList?: true;
  /** Length of the period, in months, when neither a code nor a start is given. */
  readonly defaultMonths?: number;
}

const ANNOUNCED = { name: '公告日期', field: 'ann_date' };
const REPORTED = { name: '报告期', field: 'end_date' };
const REPORT = ['end_date', 'report_type'];

const statement = (title: string, api: string, fields: string, format: DataType['format']): DataType => ({
  title, api, fields, format, range: ANNOUNCED, period: 'period', codeRequired: true, versionOf: REPORT, formalStatement: true,
});

/** Parameters, their meaning and all units come from the interface pages at https://tushare.pro/document/2 */
const DATA_TYPES: Readonly<Record<string, DataType>> = {
  forecast: {
    title: '🔮 业绩预告', api: 'forecast', format: formatForecast, range: ANNOUNCED, period: 'period',
    fields: 'ts_code,ann_date,end_date,type,p_change_min,p_change_max,net_profit_min,net_profit_max,last_parent_net,first_ann_date,summary,change_reason',
  },
  express: {
    title: '⚡ 业绩快报', api: 'express', format: formatExpress, range: ANNOUNCED, period: 'period', codeRequired: true,
    fields: 'ts_code,ann_date,end_date,revenue,operate_profit,total_profit,n_income,total_assets,total_hldr_eqy_exc_min_int,diluted_eps,diluted_roe,yoy_net_profit,bps,yoy_sales,yoy_op,yoy_tp,yoy_dedu_np,yoy_eps,yoy_roe,growth_assets,yoy_equity,growth_bps,or_last_year,op_last_year,tp_last_year,np_last_year,eps_last_year,open_net_assets,open_bps,perf_summary,is_audit,remark',
  },
  indicators: {
    title: '📊 财务指标', api: 'fina_indicator', fields: INDICATOR_FIELDS, format: formatIndicators,
    range: REPORTED, period: 'period', codeRequired: true, versionOf: ['end_date'],
  },
  dividend: {
    title: '💵 分红送股', api: 'dividend', format: formatDividend, range: ANNOUNCED, codeRequired: true,
    local: { range: true, period: 'end_date' },
    fields: 'ts_code,end_date,ann_date,div_proc,stk_div,stk_bo_rate,stk_co_rate,cash_div,cash_div_tax,record_date,ex_date,pay_date,div_listdate,imp_ann_date,base_date,base_share',
  },
  mainbz: {
    title: '🏭 主营业务构成(融合版)', api: 'fina_mainbz', format: formatMainBusinessCombined,
    range: REPORTED, period: 'period', codeRequired: true, versionOf: ['end_date', 'bz_item', 'curr_type'],
    fields: 'ts_code,end_date,bz_item,bz_sales,bz_profit,bz_cost,curr_type,update_flag',
    parts: [{ label: '产品', params: { type: 'P' } }, { label: '地区', params: { type: 'D' } }, { label: '行业', params: { type: 'I' } }],
  },
  holder_number: {
    title: '👥 股东人数', api: 'stk_holdernumber', fields: 'ts_code,ann_date,end_date,holder_num', format: formatHolderNumber,
    range: ANNOUNCED, period: 'enddate',
  },
  holder_trade: {
    title: '📊 股东增减持', api: 'stk_holdertrade', format: formatHolderTrade, range: ANNOUNCED,
    fields: 'ts_code,ann_date,holder_name,holder_type,in_de,change_vol,change_ratio,after_share,after_ratio,avg_price,total_share,begin_date,close_date',
  },
  managers: {
    title: '👔 管理层信息', api: 'stk_managers', format: formatManagement, range: ANNOUNCED,
    fields: 'ts_code,ann_date,name,gender,lev,title,edu,national,birthday,begin_date,end_date',
  },
  audit: {
    title: '🔍 财务审计意见', api: 'fina_audit', format: formatAudit, range: ANNOUNCED, period: 'period', codeRequired: true,
    fields: 'ts_code,ann_date,end_date,audit_result,audit_fees,audit_agency,audit_sign',
  },
  company_basic: {
    title: '🏢 上市公司基本信息', api: 'stock_company', format: formatCompanyBasic, completeList: true,
    fields: 'ts_code,com_name,com_id,exchange,chairman,manager,secretary,reg_capital,setup_date,province,city,introduction,website,email,office,employees,main_business,business_scope',
  },
  balance_basic: statement('⚖️ 核心资产负债表', 'balancesheet', basicFields(BALANCE), formatBasicBalance),
  balance_all: statement('⚖️ 完整资产负债表', 'balancesheet', allFields(BALANCE), formatAllBalance),
  cashflow_basic: statement('💰 基础现金流量表', 'cashflow', basicFields(CASHFLOW), formatBasicCashFlow),
  cashflow_all: statement('💰 完整现金流量表', 'cashflow', allFields(CASHFLOW), formatCashflowAll),
  income_basic: statement('💹 核心利润表', 'income', basicFields(INCOME), formatBasicIncome),
  income_all: statement('💹 完整利润表', 'income', allFields(INCOME), formatAllIncome),
  share_float: {
    title: '🔓 限售股解禁', api: 'share_float', fields: 'ts_code,ann_date,float_date,float_share,float_ratio,holder_name,share_type',
    format: formatShareFloat, range: { name: '解禁日期', field: 'float_date' },
  },
  repurchase: {
    title: '🔄 股票回购', api: 'repurchase', fields: 'ts_code,ann_date,end_date,proc,exp_date,vol,amount,high_limit,low_limit',
    format: formatRepurchase, range: ANNOUNCED, local: { code: true },
  },
  top10_holders: {
    title: '👥 前十大股东', api: 'top10_holders', format: formatTop10Holders, range: REPORTED, period: 'period', codeRequired: true,
    fields: 'ts_code,ann_date,end_date,holder_name,hold_amount,hold_ratio,hold_change,holder_type',
  },
  top10_floatholders: {
    title: '🌊 前十大流通股东', api: 'top10_floatholders', format: formatTop10FloatHolders, range: REPORTED, period: 'period', codeRequired: true,
    fields: 'ts_code,ann_date,end_date,holder_name,hold_amount,hold_ratio,hold_float_ratio,hold_change,holder_type',
  },
  pledge_stat: {
    title: '📊 股权质押统计', api: 'pledge_stat', fields: 'ts_code,end_date,pledge_count,unrest_pledge,rest_pledge,total_share,pledge_ratio',
    format: formatPledgeStat, range: { name: '统计截止日', field: 'end_date' }, local: { range: true }, exactDay: true,
  },
  pledge_detail: {
    title: '📋 股权质押明细', api: 'pledge_detail', format: formatPledgeDetail, range: ANNOUNCED,
    fields: 'ts_code,ann_date,holder_name,pledge_amount,start_date,end_date,is_release,release_date,pledgor,holding_amount,pledged_amount,p_total_ratio',
  },
  daily_basic: {
    title: '📈 每日指标（市盈率/市净率/换手率/市值）', api: 'daily_basic', format: formatDailyBasic, range: { name: '交易日期', field: 'trade_date' },
    fields: 'ts_code,trade_date,close,turnover_rate,turnover_rate_f,volume_ratio,pe,pe_ttm,pb,ps,ps_ttm,dv_ratio,dv_ttm,total_share,float_share,free_share,total_mv,circ_mv',
  },
  stk_basic: {
    // Without list_status the interface returns listed stocks only
    title: '🏷️ 股票基本信息', api: 'stock_basic', format: formatStockBasic, completeList: true,
    fallbacks: ['D', 'P', 'G', 'UN'].map(list_status => ({ list_status })),
    fields: 'ts_code,name,area,industry,fullname,enname,market,exchange,curr_type,list_status,list_date,delist_date,is_hs',
  },
  ipo: {
    title: '📋 新股上市数据', api: 'new_share', format: formatNewShares, range: { name: '上网发行日期', field: 'ipo_date' },
    local: { code: true }, completeList: true, defaultMonths: 12,
    fields: 'ts_code,sub_code,name,ipo_date,issue_date,amount,market_amount,price,pe,limit_amount,funds,ballot',
  },
};

export const STATEMENT_TYPES = Object.keys(DATA_TYPES).filter(name => DATA_TYPES[name].formalStatement);

interface Query {
  readonly type: DataType;
  readonly cutoff?: FilingCutoff;
  /** Some interfaces accept several codes, separated by commas. */
  readonly code?: string;
  readonly period?: string;
  readonly start_date?: string;
  readonly end_date?: string;
  /** Set when the start is this tool's choice, not the caller's. */
  readonly defaultMonths?: number;
}

const takesPeriod = (type: DataType) => Boolean(type.period ?? type.local?.period);

function queryOf(args: Args): Query {
  const type = Object.hasOwn(DATA_TYPES, args.data_type) ? DATA_TYPES[args.data_type] : undefined;
  if (!type) throw invalidInput(`data_type 应为 ${Object.keys(DATA_TYPES).join('、')} 之一`);
  const code = args.ts_code?.trim().toUpperCase() || undefined;
  if (type.codeRequired && !code) throw invalidInput(`data_type=${args.data_type} 需要 ts_code（股票代码），如 600519.SH`);

  const period = takesPeriod(type) ? normalizeOptionalDate(args.period, 'period') : undefined;
  if (args.as_of !== undefined) {
    if (!type.formalStatement) throw invalidInput('as_of 仅适用于正式利润表、资产负债表和现金流量表。');
    if (!isIsoDay(args.as_of)) throw invalidInput('as_of 应为有效的上海日期 YYYY-MM-DD。');
    if (!code || !/^\d{6}\.(?:SH|SZ|BJ)$/.test(code)) throw invalidInput('as_of 需要单个 A 股 ts_code，如 600519.SH。');
    if (!period) throw invalidInput('as_of 需要指定报告期 period（YYYYMMDD）。');
    return { type, code, period, cutoff: { code, period, asOf: args.as_of } };
  }
  if (period || !type.range) return { type, code, period };
  const range = { start_date: normalizeOptionalDate(args.start_date, 'start_date'), end_date: normalizeOptionalDate(args.end_date, 'end_date') };
  const months = code || range.start_date ? undefined : type.defaultMonths;
  return { type, code, ...(months ? { ...dateWindow(range, { months }), defaultMonths: months } : range) };
}

function requestParams({ type, code, period, start_date, end_date }: Query): Record<string, string> {
  return {
    ...(code && !type.local?.code && { ts_code: code }),
    ...(period && type.period && { [type.period]: period }),
    ...(start_date && !type.local?.range && { start_date }),
    ...(end_date && (!type.local?.range || (type.exactDay && !code)) && { end_date }),
  };
}

function isWanted(row: TushareRow, { type, code, period, start_date, end_date }: Query): boolean {
  if (type.local?.code && code && !code.split(',').includes(row.ts_code)) return false;
  if (type.local?.period && period) return row[type.local.period] === period;
  const date = type.local?.range && type.range && row[type.range.field];
  // A row without a date cannot be judged, so it stays visible
  return !date || ((!start_date || date >= start_date) && (!end_date || date <= end_date));
}

async function request(query: Query, extra: Record<string, string> = {}): Promise<TushareResult> {
  // Without a code the answer can be the whole market, so one page is taken and the rest disclosed
  const enough = query.code || query.type.completeList ? undefined : () => true;
  return callTushare(query.type.api, { ...requestParams(query), ...extra }, query.type.fields, { enough });
}

function select(query: Query, rows: readonly TushareRow[]): TushareRow[] {
  const wanted = rows.filter(row => isWanted(row, query));
  return query.type.versionOf ? currentVersions(wanted, ['ts_code', ...query.type.versionOf]) : wanted;
}

/** The rows of all requests, and a note for each one that failed, is empty or stops early. */
async function collect(query: Query) {
  const { type, code } = query;
  const notes: string[] = [];
  let rows: TushareRow[] = [];
  let received: TushareRow[] = [];
  let truncated = false;
  let failure: unknown;
  for (const { label, params } of type.parts ?? [{ label: undefined, params: {} }]) {
    try {
      const result = await request(query, params);
      const part = select(query, result.data);
      rows = rows.concat(label ? part.map(row => ({ ...row, bz_type: label })) : part);
      received = received.concat(result.data);
      truncated ||= result.truncated;
      if (label && !part.length) notes.push(`按${label}的构成没有数据。`);
      if (label && result.truncated) notes.push(`按${label}的构成没有取全。`);
    } catch (error) {
      failure ??= error;
      notes.push(`按${label}的构成未取得：${reasonOf(error)}。`);
    }
  }
  if (failure && !rows.length) throw failure;

  for (const params of code && !rows.length ? type.fallbacks ?? [] : []) {
    rows = select(query, (await request(query, params)).data);
    if (rows.length) break;
  }
  if (truncated && type.local?.code && code) notes.push('接口不能按代码筛选，本结果是在下述范围的全市场记录里查找的。');
  return { rows, notes, incomplete: incompleteNotice({ data: type.local ? received : rows, truncated }, type.range?.field) };
}

/** How the rows were selected. A range by announcement date is easily taken for one by report period. */
function basis({ type, code, period, start_date, end_date, defaultMonths }: Query, askedPeriod: string | undefined): string[] {
  const name = type.range?.name;
  const hint = type.range === ANNOUNCED && takesPeriod(type) ? '；查某一期请用 period' : '';
  return [
    ...(askedPeriod && !takesPeriod(type) ? [`period 不适用于本类型，已忽略${name ? `；start_date 和 end_date 按${name}筛选` : ''}。`] : []),
    ...(period ? [`报告期 ${period}。`] : []),
    ...(start_date || end_date ? [`日期范围按${name}筛选（${start_date ?? '最早'} 至 ${end_date ?? '最新'}）${hint}。`] : []),
    ...(defaultMonths ? [`未指定起始日期，默认取截止日之前 ${defaultMonths} 个月。`] : []),
    ...(type.exactDay && !code && end_date ? [`未指定 ts_code，只取 ${end_date} 当天的统计。`] : []),
    ...(type.versionOf ? ['同一报告期有多个版本时只列最新版本。'] : []),
  ];
}

/** Use raw pages: selecting currentVersions before the cutoff can erase a prior filing. */
async function historicalStatement(query: Query, cutoff: FilingCutoff) {
  // Extra requests consume provider quota. Keep one query unless the operator opts in.
  const expanded = readEnv('FINANCE_TUSHARE_STATEMENT_HISTORY') === '1';
  const pages: TushareRow[] = [];
  let gap: string | undefined;
  for (const type of expanded ? ['1', '4', '5'] : ['']) {
    const { data, truncated } = await request(query, type ? { report_type: type } : {});
    if (truncated) gap = '公告版本未取全，无法确认截止日版本。';
    if (type && data.some(row => String(row.report_type) !== type ||
        row.ts_code !== cutoff.code || row.end_date !== cutoff.period)) {
      gap = '返回的代码、报告期或报表类型与请求不符，无法确认版本。';
    }
    if (gap) break;
    pages.push(...data);
  }
  const selected = gap ? { gap } : statementAt(pages, cutoff);
  const { code, period, asOf } = cutoff;
  const header = `# ${code} ${query.type.title}\n\n> 报告期 ${period}；截至 ${asOf} 上海日终，按实际公告日期 f_ann_date 与公告日期的较晚者筛选合并报表。\n`;
  const basis = { as_of: asOf, period, ts_code: code, time_zone: 'Asia/Shanghai', precision: 'day',
    report_types_requested: expanded ? ['1', '4', '5'] : ['default'] };
  if ('gap' in selected || !hasStatementFigure(query.type.fields, selected.row)) {
    const reason = 'gap' in selected ? selected.gap : '截止日所选版本没有可用的请求科目数值，未回退到旧版。';
    return {
      ...recordResult(`${header}> 未覆盖：${reason}未改用最新版。\n`, false),
      structuredContent: { history: { ...basis, coverage: 'uncovered', reason } },
    };
  }
  const note = '> ' + (expanded ? '已请求 1、4、5 三类报表。' : '只请求来源默认报表。')
    + '仅取来源返回版本中截至当日可见的最近一版，不保证更正历史完整，不能推断盘中可见。\n\n';
  const label = selected.kind === 'comparative' ? '后续年度披露的同期比较数，不一定为会计差错更正' : '正式合并报表';
  return {
    ...recordResult(header + `> ${label}；可知日 ${selected.available}。\n` + note + query.type.format([selected.row]), true),
    structuredContent: { history: { ...basis, filed: selected.filed, available_on: selected.available,
      report_type: selected.kind === 'comparative' ? '4' : '1', filing_kind: selected.kind, coverage: 'returned_versions_only' } },
  };
}

export const companyPerformance = {
  async run(args: Args) {
    try {
      console.log('公司综合表现查询参数:', args);
      const query = queryOf(args);
      if (query.cutoff) return await historicalStatement(query, query.cutoff);
      const { rows, notes, incomplete } = await collect(query);
      const header = [...basis(query, args.period), ...notes].map(note => `> ${note}\n`).join('');
      const body = rows.length ? query.type.format(rows) : '没有符合条件的记录。\n\n';
      const text = `# 📊 ${query.code ?? '全市场'} 公司财务表现分析\n\n${header && `${header}\n`}${incomplete}## ${query.type.title}\n\n${body}---\n`;
      return recordResult(text, rows.length > 0);
    } catch (error) {
      console.error('公司综合表现查询错误:', error);
      return failed(error, {
        content: [{ type: 'text', text: `查询公司综合表现数据时发生错误: ${error instanceof Error ? error.message : '未知错误'}` }],
      });
    }
  },
};
