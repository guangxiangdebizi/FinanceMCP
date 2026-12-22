/**
 * Declarative mapping of FinanceMCP tools onto Gildata interfaces. Data only:
 * adding coverage means adding a row here, never a branch elsewhere.
 */

export interface ColumnRule {
  /** Upstream column, matched without regard to case because upstream mixes conventions. */
  readonly from: string;
  readonly key: string;
  readonly label: string;
  /** Multiplier from the upstream unit to `unit`. */
  readonly scale?: number;
  /** `currency` resolves to the row's own currency code. */
  readonly unit?: string;
  readonly type?: 'string' | 'number' | 'date';
  readonly priority: number;
  /** A response without this column is rejected instead of being shown with a gap. */
  readonly required?: true;
}

export type ParamSpec =
  | { readonly value: unknown }
  | { readonly from: 'code' | 'innerCode' | 'subjects' | 'begin' | 'end' }
  | { readonly from: 'text'; readonly arg: string };

export interface SeriesRule {
  readonly title: string;
  /** Patterns that must each match one ":"-separated segment of the indicator name. */
  readonly require: readonly RegExp[];
}

export interface ToolMapping {
  readonly tool: string;
  readonly api: string;
  readonly title: string;
  /** Allowed values per argument; `undefined` in the list means "may be omitted". */
  readonly when: Readonly<Record<string, readonly (string | undefined)[]>>;
  /** Argument that must be present and match, compared after upper-casing. */
  readonly input?: { readonly arg: string; readonly pattern: RegExp; readonly example: string };
  /** Set when upstream only accepts an internal code, which has to be looked up first. */
  readonly recall?: 'hk' | 'us';
  readonly period?: { readonly defaultDays: number; readonly exactArg?: string };
  readonly params: Readonly<Record<string, ParamSpec>>;
  readonly pageSize: number;
  readonly maxPages: number;
  readonly columns: readonly ColumnRule[];
  /** Whether upstream columns without a rule are kept as they are. */
  readonly rest: 'keep' | 'drop';
  /** Used only when upstream returns no currency column. */
  readonly fallbackCurrency?: string;
  readonly subjects?: readonly string[];
  readonly series?: { readonly allow: readonly RegExp[]; readonly frequency: string; readonly pick: readonly SeriesRule[] };
  readonly notes?: readonly string[];
}

/** Checked locally because upstream answers a missing one with an empty or unrelated table. */
export const REQUIRED_PARAMS: Readonly<Record<string, readonly string[]>> = {
  StockDailyQuote: ['stockObject'],
  HKStockDailyQuotes: ['stockObject'],
  USStockDailyQuotes: ['stockObject'],
  IndexDailyQuote: ['indexObject'],
  CompanyBasicInfo: ['stockObject'],
  FinancialStatement: ['stockObject', 'finStatementSubject', 'code'],
  MacroIndustryEDB: ['keyWord'],
  NewsInfoList: ['keyWord'],
  ItemDetailQuery: ['detailApiUrl', 'detailApiParams'],
};

export const CURRENCY_ALIASES: Readonly<Record<string, string>> = {
  人民币: 'CNY', 人民币元: 'CNY', RMB: 'CNY', 港币: 'HKD', 港元: 'HKD', 美元: 'USD',
};

/** Columns that only make sense as input of ItemDetailQuery. */
export const DRILL_DOWN_COLUMNS: readonly string[] = ['detailApiUrl', 'detailApiParams'];

const WAN = 1e4;
const YI = 1e8;

// B shares are excluded: they trade in USD or HKD while this interface has no currency column.
const A_SHARE = /^(?!9\d{5}\.SH|2\d{5}\.SZ)\d{6}\.(SH|SZ|BJ)$/;
const HK_SHARE = /^\d{1,5}(\.HK)?$/;
const US_SHARE = /^[A-Z][A-Z0-9]{0,9}([.-][A-Z]{1,2})?$/;
// Overseas indices are excluded: this interface does not state their turnover currency.
const MAINLAND_INDEX = /^[A-Z0-9]{4,12}\.(SH|SZ|BJ|CSI|SI|CB|NQ)$/;

const quoteColumns = (volumeScale: number, amountScale: number): readonly ColumnRule[] => [
  { from: 'tradingday', key: 'trade_date', label: '交易日', type: 'date', priority: 0, required: true },
  { from: 'closeprice', key: 'close', label: '收盘价', unit: 'currency', type: 'number', priority: 1, required: true },
  { from: 'changepct', key: 'pct_chg', label: '涨跌幅', unit: '%', type: 'number', priority: 2 },
  { from: 'turnovervolume', key: 'volume', label: '成交量', unit: 'share', scale: volumeScale, type: 'number', priority: 3, required: true },
  { from: 'turnovervalue', key: 'amount', label: '成交额', unit: 'currency', scale: amountScale, type: 'number', priority: 4, required: true },
  { from: 'openprice', key: 'open', label: '开盘价', unit: 'currency', type: 'number', priority: 5 },
  { from: 'highprice', key: 'high', label: '最高价', unit: 'currency', type: 'number', priority: 6 },
  { from: 'lowprice', key: 'low', label: '最低价', unit: 'currency', type: 'number', priority: 7 },
  { from: 'prevcloseprice', key: 'pre_close', label: '前收盘价', unit: 'currency', type: 'number', priority: 8 },
  { from: 'changeofprice', key: 'change', label: '涨跌额', unit: 'currency', type: 'number', priority: 9 },
  { from: 'turnoverrate', key: 'turnover_rate', label: '换手率', unit: '%', type: 'number', priority: 10 },
  { from: 'avgprice', key: 'avg_price', label: '均价', unit: 'currency', type: 'number', priority: 11 },
  { from: 'rangepct', key: 'amplitude', label: '振幅', unit: '%', type: 'number', priority: 12 },
  { from: 'volumeratio', key: 'volume_ratio', label: '量比', type: 'number', priority: 13 },
  { from: 'turnoverdeals', key: 'deals', label: '成交笔数', type: 'number', priority: 14 },
  { from: 'ifsuspend', key: 'suspended', label: '是否停牌', type: 'string', priority: 15 },
  { from: 'restorationstatus', key: 'adjustment', label: '复权方式', type: 'string', priority: 16 },
  { from: 'gilcode', key: 'code', label: '代码', type: 'string', priority: 17 },
  { from: 'stockname', key: 'name', label: '名称', type: 'string', priority: 18 },
  { from: 'currency', key: 'currency', label: '币种', type: 'string', priority: 19 },
];

const INDEX_COLUMNS: readonly ColumnRule[] = [
  { from: 'tradingday', key: 'trade_date', label: '交易日', type: 'date', priority: 0, required: true },
  { from: 'closeprice', key: 'close', label: '收盘点位', unit: '点', type: 'number', priority: 1, required: true },
  { from: 'changepct', key: 'pct_chg', label: '涨跌幅', unit: '%', type: 'number', priority: 2 },
  { from: 'turnovervolume', key: 'volume', label: '成交量', unit: 'share', scale: WAN, type: 'number', priority: 3, required: true },
  { from: 'turnovervalue', key: 'amount', label: '成交额', unit: 'currency', scale: YI, type: 'number', priority: 4, required: true },
  { from: 'openprice', key: 'open', label: '开盘点位', unit: '点', type: 'number', priority: 5 },
  { from: 'highprice', key: 'high', label: '最高点位', unit: '点', type: 'number', priority: 6 },
  { from: 'lowprice', key: 'low', label: '最低点位', unit: '点', type: 'number', priority: 7 },
  { from: 'prevcloseprice', key: 'pre_close', label: '昨收点位', unit: '点', type: 'number', priority: 8 },
  { from: 'changeofprice', key: 'change', label: '涨跌点数', unit: '点', type: 'number', priority: 9 },
  { from: 'turnoverrate', key: 'turnover_rate', label: '换手率', unit: '%', type: 'number', priority: 10 },
  { from: 'negotiablemv', key: 'market_value', label: '指数市值', unit: 'currency', scale: YI, type: 'number', priority: 11 },
  { from: 'volumeratio', key: 'volume_ratio', label: '量比', type: 'number', priority: 12 },
  { from: 'upcount', key: 'up_count', label: '上涨家数', type: 'number', priority: 13 },
  { from: 'flatcount', key: 'flat_count', label: '平盘家数', type: 'number', priority: 14 },
  { from: 'downcount', key: 'down_count', label: '下跌家数', type: 'number', priority: 15 },
  { from: 'limitupcount', key: 'limit_up_count', label: '涨停家数', type: 'number', priority: 16 },
  { from: 'limitdowncount', key: 'limit_down_count', label: '跌停家数', type: 'number', priority: 17 },
  { from: 'gilcode', key: 'code', label: '代码', type: 'string', priority: 18 },
  { from: 'indexname', key: 'name', label: '名称', type: 'string', priority: 19 },
];

const COMPANY_COLUMNS: readonly ColumnRule[] = [
  { from: 'gilcode', key: 'code', label: '代码', type: 'string', priority: 0 },
  { from: 'chiname', key: 'full_name', label: '公司全称', type: 'string', priority: 1 },
  { from: 'industrysw', key: 'industry_sw', label: '所属申万行业', type: 'string', priority: 2 },
  { from: 'businessmajor', key: 'business_scope', label: '主营范围', type: 'string', priority: 3 },
  { from: 'regcapital', key: 'registered_capital', label: '注册资本', unit: 'currency', scale: WAN, type: 'number', priority: 4 },
  { from: 'employeesum', key: 'employees', label: '员工人数', type: 'number', priority: 5 },
  { from: 'listeddate', key: 'list_date', label: '上市日期', type: 'date', priority: 6 },
  { from: 'establishmentdate', key: 'setup_date', label: '成立日期', type: 'date', priority: 7 },
];

const NEWS_COLUMNS: readonly ColumnRule[] = [
  { from: 'publishTime', key: 'publish_time', label: '发布时间', type: 'date', priority: 0 },
  { from: 'title', key: 'title', label: '标题', type: 'string', priority: 1 },
  { from: 'mediaName', key: 'source', label: '来源', type: 'string', priority: 2 },
  { from: 'contentAbstract', key: 'summary', label: '摘要', type: 'string', priority: 3 },
  { from: 'linkAddress', key: 'url', label: '链接', type: 'string', priority: 4 },
  { from: 'secuname', key: 'related_name', label: '相关标的', type: 'string', priority: 5 },
  { from: 'secucode', key: 'related_code', label: '相关代码', type: 'string', priority: 6 },
];

const DATE_RANGE = { beginDate: { from: 'begin' }, endDate: { from: 'end' } } as const;
const DAILY = { period: { defaultDays: 30 }, pageSize: 200, maxPages: 5, rest: 'drop' } as const;

const statement = (dataType: string, title: string, subjects: readonly string[]): ToolMapping => ({
  tool: 'company_performance',
  api: 'FinancialStatement',
  title,
  when: { data_type: [dataType] },
  input: { arg: 'ts_code', pattern: A_SHARE, example: '600000.SH' },
  period: { defaultDays: 730, exactArg: 'period' },
  params: {
    stockObject: { from: 'code' },
    finStatementSubject: { from: 'subjects' },
    code: { value: 'RAGAPI.FinancialStatement' },
    // 1 = CNY yuan. The upstream default is 100 million.
    unit: { value: '1' },
    accountingMethod: { value: ['A'] },
    mergedAdjustedSymbol: { value: '1' },
    ...DATE_RANGE,
  },
  pageSize: 200,
  maxPages: 5,
  columns: [],
  rest: 'keep',
  fallbackCurrency: 'CNY',
  subjects,
  notes: ['口径：合并报表，累计值；科目金额按“元”请求'],
});

const macro = (
  indicator: string,
  title: string,
  keyWord: string,
  frequency: string,
  pick: readonly SeriesRule[],
): ToolMapping => ({
  tool: 'macro_econ',
  api: 'MacroIndustryEDB',
  title,
  when: { indicator: [indicator] },
  period: { defaultDays: 365 },
  params: { keyWord: { value: keyWord }, ...DATE_RANGE },
  pageSize: 200,
  maxPages: 1,
  columns: [],
  rest: 'keep',
  series: {
    frequency,
    pick,
    allow: [/^中国$/, /^全国$/, /^总指数$/, /^当期值$/, /^当月值$/, /^期末值$/, /^累计值$/, /^现价$/, /^当年价$/, /^[年季月周日]$/],
  },
});

export const TOOL_MAPPINGS: readonly ToolMapping[] = [
  {
    tool: 'stock_data',
    api: 'StockDailyQuote',
    title: 'A股日行情',
    when: { market_type: ['cn'], timeframe: ['daily', undefined], indicators: [undefined] },
    input: { arg: 'code', pattern: A_SHARE, example: '600000.SH' },
    // 3 = unadjusted, matching Tushare `daily`. The upstream default is forward-adjusted.
    params: { stockObject: { from: 'code' }, restorationStatus: { value: '3' }, ...DATE_RANGE },
    columns: quoteColumns(WAN, WAN),
    fallbackCurrency: 'CNY',
    notes: ['价格不复权'],
    ...DAILY,
  },
  {
    tool: 'stock_data',
    api: 'HKStockDailyQuotes',
    title: '港股日行情',
    when: { market_type: ['hk'], indicators: [undefined] },
    input: { arg: 'code', pattern: HK_SHARE, example: '00700.HK' },
    recall: 'hk',
    params: { stockObject: { from: 'innerCode' }, ...DATE_RANGE },
    columns: quoteColumns(1, 1),
    ...DAILY,
  },
  {
    tool: 'stock_data',
    api: 'USStockDailyQuotes',
    title: '美股日行情',
    when: { market_type: ['us'], indicators: [undefined] },
    input: { arg: 'code', pattern: US_SHARE, example: 'AAPL' },
    recall: 'us',
    params: { stockObject: { from: 'innerCode' }, ...DATE_RANGE },
    columns: quoteColumns(WAN, WAN),
    ...DAILY,
  },
  {
    tool: 'index_data',
    api: 'IndexDailyQuote',
    title: '指数日行情',
    when: { data_type: ['daily', undefined] },
    input: { arg: 'code', pattern: MAINLAND_INDEX, example: '000300.SH' },
    params: { indexObject: { from: 'code' }, ...DATE_RANGE },
    columns: INDEX_COLUMNS,
    fallbackCurrency: 'CNY',
    ...DAILY,
  },
  {
    tool: 'company_performance',
    api: 'CompanyBasicInfo',
    title: '公司简介',
    when: { data_type: ['company_basic'] },
    input: { arg: 'ts_code', pattern: A_SHARE, example: '600000.SH' },
    params: { stockObject: { from: 'code' } },
    pageSize: 10,
    maxPages: 1,
    columns: COMPANY_COLUMNS,
    rest: 'keep',
    fallbackCurrency: 'CNY',
  },
  statement('income_basic', '利润表（核心科目）', [
    '营业总收入', '营业收入', '营业总成本', '营业成本', '营业利润', '利润总额', '所得税费用', '净利润',
    '归属于母公司所有者的净利润', '基本每股收益', '稀释每股收益',
  ]),
  statement('balance_basic', '资产负债表（核心科目）', [
    '资产总计', '流动资产合计', '非流动资产合计', '负债合计', '流动负债合计', '非流动负债合计',
    '归属于母公司股东权益合计', '所有者权益合计',
  ]),
  statement('cashflow_basic', '现金流量表（核心科目）', [
    '经营活动产生的现金流量净额', '投资活动产生的现金流量净额', '筹资活动产生的现金流量净额',
    '现金及现金等价物净增加额', '期初现金及现金等价物余额', '期末现金及现金等价物余额',
  ]),
  macro('cpi', '居民消费价格指数（CPI）', '居民消费价格指数(CPI):上年同月=100', '月', [
    { title: 'CPI（上年同月=100）', require: [/^居民消费价格指数(\(CPI\))?$/, /^上年同月=100$/] },
  ]),
  macro('ppi', '工业生产者出厂价格指数（PPI）', '工业生产者出厂价格指数(PPI):上年同月=100', '月', [
    { title: 'PPI（上年同月=100）', require: [/^工业生产者出厂价格指数(\(PPI\))?$/, /^上年同月=100$/] },
  ]),
  macro('gdp', '国内生产总值（GDP）', '国内生产总值(GDP)', '季', [
    { title: 'GDP（累计值）', require: [/^国内生产总值(\(GDP\))?$/, /^累计值$/] },
  ]),
  macro('cn_m', '货币供应量', '货币供应量', '月', [
    { title: 'M2', require: [/^(货币供应量)?\(?M2\)?$|^货币和准货币(供应量)?\(M2\)$/] },
    { title: 'M1', require: [/^(货币供应量)?\(?M1\)?$|^(狭义)?货币(供应量)?\(M1\)$/] },
    { title: 'M0', require: [/^(货币供应量)?\(?M0\)?$|^流通中(的)?(现金|货币)(供应量)?\(M0\)$/] },
  ]),
  macro('cn_pmi', '采购经理指数（PMI）', '采购经理指数(PMI)', '月', [
    { title: '制造业 PMI', require: [/^制造业采购经理指数(\(PMI\))?$|^制造业PMI$/] },
  ]),
  macro('cn_sf', '社会融资规模', '社会融资规模', '月', [
    { title: '社会融资规模增量（当月值）', require: [/^社会融资规模(增量)?$/, /^当[月期]值$/] },
  ]),
  {
    tool: 'finance_news',
    api: 'NewsInfoList',
    title: '全网舆情',
    when: {},
    input: { arg: 'query', pattern: /\S/, example: '半导体 出口' },
    params: { keyWord: { from: 'text', arg: 'query' } },
    pageSize: 20,
    maxPages: 1,
    columns: NEWS_COLUMNS,
    rest: 'drop',
  },
];

/** tools/list carries no category, so it is derived from the interface title. First match wins. */
export const CATEGORY_RULES: readonly { readonly category: string; readonly pattern: RegExp }[] = [
  { category: '辅助', pattern: /入参|下钻|召回/ },
  { category: '港股', pattern: /港股|港交所/ },
  { category: '美股', pattern: /美股|纳斯达克/ },
  { category: '基金', pattern: /基金|ETF/i },
  { category: '债券', pattern: /债/ },
  { category: '期货期权', pattern: /期货|期权/ },
  { category: '指数', pattern: /指数/ },
  { category: '宏观行业', pattern: /宏观|行业|EDB/i },
  { category: '资讯公告', pattern: /舆情|新闻|公告|研报|法规|政策|处罚|会议/ },
  { category: '公司财务', pattern: /财务|报表|利润|资产负债|现金流|业绩|主营/ },
  { category: '股票', pattern: /股|公司|行情/ },
];
