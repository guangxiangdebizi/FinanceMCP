import { recordResult } from '../../../toolResult.js';
import { failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { convertUnit, parseNumber, type Unit } from '../../../utils/units.js';
import {
  callTushare, incompleteNotice, newestDay, newestDayComplete, type TushareResult, type TushareRow,
} from '../client.js';
import { dateWindow, shanghaiToday } from '../dates.js';
import { MISSING, shown } from '../figures.js';
import { newestFirst } from '../rows.js';

type Args = {
  query_type?: string;
  ts_code?: string;
  start_date?: string;
  end_date?: string;
  content_type?: string;
  trade_date?: string;
};

interface Interface {
  readonly api: string;
  readonly fields: string;
  readonly subject: string;
  /** The rows belong to single securities: a code picks one, without a code all are listed. */
  readonly perSecurity?: boolean;
  /** Default period when no date is given. Connect holdings of A shares are published quarterly, so they need a year. */
  readonly months: number;
}

/** Tushare 没有非 DC 版本的大盘和板块资金流向接口。moneyflow_mkt_dc 与 moneyflow_ind_dc 都需要 6000 积分。 */
const INTERFACES = {
  market: {
    api: 'moneyflow_mkt_dc', subject: '大盘资金流向', months: 1,
    fields: 'trade_date,close_sh,pct_change_sh,close_sz,pct_change_sz,net_amount,net_amount_rate,buy_elg_amount,buy_elg_amount_rate,buy_lg_amount,buy_lg_amount_rate,buy_md_amount,buy_md_amount_rate,buy_sm_amount,buy_sm_amount_rate',
  },
  sector: {
    api: 'moneyflow_ind_dc', subject: '板块资金流向', perSecurity: true, months: 1,
    fields: 'trade_date,content_type,ts_code,name,pct_change,close,net_amount,net_amount_rate,buy_elg_amount,buy_elg_amount_rate,buy_lg_amount,buy_lg_amount_rate,buy_md_amount,buy_md_amount_rate,buy_sm_amount,buy_sm_amount_rate,rank',
  },
  stock: {
    api: 'moneyflow', subject: '个股资金流向', perSecurity: true, months: 1,
    fields: 'ts_code,trade_date,buy_sm_amount,sell_sm_amount,buy_md_amount,sell_md_amount,buy_lg_amount,sell_lg_amount,buy_elg_amount,sell_elg_amount,net_mf_amount',
  },
  hsgt_flow: {
    api: 'moneyflow_hsgt', subject: '沪深港通每日资金流', months: 1,
    fields: 'trade_date,ggt_ss,ggt_sz,hgt,sgt,north_money,south_money',
  },
  stock_ths: {
    api: 'moneyflow_ths', subject: '同花顺个股资金流', perSecurity: true, months: 1,
    fields: 'trade_date,ts_code,name,pct_change,latest,net_amount,net_d5_amount,buy_lg_amount,buy_lg_amount_rate,buy_md_amount,buy_md_amount_rate,buy_sm_amount,buy_sm_amount_rate',
  },
  concept_ths: {
    api: 'moneyflow_cnt_ths', subject: '同花顺概念资金流', perSecurity: true, months: 1,
    fields: 'trade_date,ts_code,name,lead_stock,close_price,pct_change,industry_index,company_num,pct_change_stock,net_buy_amount,net_sell_amount,net_amount',
  },
  connect_holding: {
    api: 'hk_hold', subject: '沪深港股通持股', perSecurity: true, months: 12,
    fields: 'code,trade_date,ts_code,name,vol,ratio,exchange',
  },
  connect_top10: {
    api: 'hsgt_top10', subject: '沪深港通十大成交股', months: 1,
    fields: 'trade_date,ts_code,name,close,change,rank,market_type,amount,net_amount,buy,sell',
  },
} as const satisfies Record<string, Interface>;

const QUERY_TYPES = ['stock', 'market', 'sector', 'northbound', 'hsgt_flow', 'stock_ths', 'concept_ths'] as const;
type QueryType = (typeof QUERY_TYPES)[number];

/**
 * From this day on the exchanges publish only the total turnover of northbound
 * trading. The upstream fields keep their names but hold turnover.
 * https://www.sse.com.cn/aboutus/mediacenter/hotandd/c/c_20240412_10753188.shtml
 */
const NORTHBOUND_NET_ENDS = '20240819';
const NORTHBOUND_NOTE = '> 说明：2024-08-19 起，交易所只公布北向（沪股通、深股通）的成交总额，不再公布买入、卖出和净买入，所以没有北向净流入数据。成交额不代表资金流入或流出。\n\n';
const hasNorthboundNet = (row: TushareRow) => String(row.trade_date) < NORTHBOUND_NET_ENDS;

/** 沪深股通（A 股）持股从这一天起改为季度披露。 */
const QUARTERLY_HOLDING_SINCE = '20240820';
const QUARTERLY_HOLDING_NOTE = '沪深股通（A 股）持股自 2024-08-20 起由交易所按季度披露，季度之间没有数据，请查询包含季度末的日期区间。';

export const moneyFlow = {
  async run(input: Args) {
    try {
      console.log('资金流向数据查询参数:', input);
      const args = normalizeArgs(input);
      const queryType = resolveQueryType(args);

      if (queryType === 'northbound') {
        if (!args.ts_code && !args.trade_date) {
          throw invalidInput('query_type=northbound 不带 ts_code 时，请填写 trade_date（查当日十大成交股）；查持股请填写 ts_code');
        }
        return await (args.ts_code
          ? answer(INTERFACES.connect_holding, args, result => formatConnectHolding(result, args.ts_code!), holdingHint(args))
          : answer(INTERFACES.connect_top10, args, formatConnectTop10));
      }
      return await answer(INTERFACES[queryType], args, result => FORMATTERS[queryType](result, args.ts_code));
    } catch (error) {
      console.error('资金流向数据查询错误:', error);
      return failed(error, {
        content: [{
          type: 'text',
          text: `查询资金流向数据时发生错误: ${error instanceof Error ? error.message : '未知错误'}`
        }]
      });
    }
  }
};

function normalizeArgs(args: Args): Args {
  return {
    ...args,
    query_type: args.query_type?.trim().toLowerCase() || undefined,
    ts_code: args.ts_code?.trim().toUpperCase() || undefined,
    trade_date: normalizeOptionalDate(args.trade_date, 'trade_date'),
    start_date: normalizeOptionalDate(args.start_date, 'start_date'),
    end_date: normalizeOptionalDate(args.end_date, 'end_date'),
  };
}

/** 没有指定类型时：没有 ts_code 是大盘，BK 开头是板块，否则是个股。 */
function resolveQueryType({ query_type, ts_code }: Args): QueryType {
  if (!query_type) return !ts_code ? 'market' : ts_code.startsWith('BK') ? 'sector' : 'stock';
  const type = QUERY_TYPES.find(name => name === query_type);
  if (!type) throw invalidInput(`参数 query_type 应为 ${QUERY_TYPES.join('、')} 之一`);
  return type;
}

/** Fetches one interface for the requested period and words the answer, also when there are no records. */
async function answer(
  source: Interface,
  args: Args,
  format: (result: TushareResult) => string,
  hint = '可能是非交易日、数据尚未更新，或该代码不在接口范围内。',
) {
  const { api, fields, subject, perSecurity, months } = source;
  if (args.ts_code && !perSecurity) {
    throw invalidInput(`query_type=${args.query_type} 是汇总数据，不区分代码。个股请用 stock，板块请用 sector，单只股票的沪深港通持股请用 northbound；查汇总请去掉 ts_code`);
  }
  const target = {
    ...(args.ts_code && { ts_code: args.ts_code }),
    ...(source === INTERFACES.sector && args.content_type && { content_type: args.content_type }),
  };
  const dated = Boolean(args.trade_date || args.start_date || args.end_date);
  const window = dateWindow(args, { months });
  const period = args.trade_date ? { trade_date: args.trade_date } : window;

  let result: TushareResult;
  let note = '';
  if (dated || args.ts_code || !perSecurity) {
    result = await callTushare(api, { ...target, ...period }, fields);
    if (!dated) note = `> 未指定日期，本结果为最近 ${months} 个月（${window.start_date} 至 ${window.end_date}）。\n\n`;
  } else {
    // A month of every security is no answer, so a list without dates is the newest day.
    const latest = newestDay(await callTushare(api, { ...target, ...period }, fields, { enough: newestDayComplete }));
    result = latest;
    note = `> 未指定日期，本结果为最近一个交易日（${latest.date}）。\n\n`;
  }

  if (!result.data.length) {
    const when = args.trade_date ?? `${window.start_date} 至 ${window.end_date}`;
    const text = `# ${subject}${args.ts_code ? ` — ${args.ts_code}` : ''}\n\n暂无数据：${when} 没有记录。${hint}\n\n---\n*数据来源: Tushare ${api}*`;
    return recordResult(text, false);
  }
  const [title, ...body] = format(result).split('\n\n');
  return { content: [{ type: 'text', text: `${title}\n\n${note}${incompleteNotice(result)}${body.join('\n\n')}` }] };
}

function holdingHint({ ts_code = '', trade_date, end_date }: Args): string | undefined {
  const isAShare = /\.(SH|SZ)$/.test(ts_code);
  return isAShare && (trade_date ?? end_date ?? shanghaiToday()) >= QUARTERLY_HOLDING_SINCE ? QUARTERLY_HOLDING_NOTE : undefined;
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |\n`;
  return line(header) + `|${header.map(() => '------').join('|')}|\n` + rows.map(line).join('');
}

// ── 沪深港通 ─────────────────────────────────────────────────────────────────

function formatConnectHolding({ data }: TushareResult, tsCode: string): string {
  const rows = newestFirst(data);
  const quarterly = rows.some(row => /\.(SH|SZ)$/.test(String(row.ts_code)) && String(row.trade_date) >= QUARTERLY_HOLDING_SINCE);
  return `# 🌐 沪深港股通持股数据\n\n**查询方式**: 沪深港股通持股明细 (hk_hold)  股票: ${tsCode}\n\n`
    + (quarterly ? `> 说明：${QUARTERLY_HOLDING_NOTE}\n\n` : '')
    + table(
      ['日期', '原始代码', 'TS代码', '名称', '持股数量(股)', '持股占比%', '类型'],
      rows.map(row => [row.trade_date, row.code, row.ts_code, row.name, row.vol, row.ratio, row.exchange].map(value => shown(value))),
    )
    + '\n---\n*数据来源: Tushare hk_hold*';
}

const MARKETS: Readonly<Record<string, string>> = { 1: '沪市', 3: '深市' };

function formatConnectTop10({ data }: TushareResult): string {
  const rows = [...data].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  return `# 🌐 北向资金数据\n\n**查询方式**: 沪深港通十大成交股 (hsgt_top10)  日期: ${rows[0].trade_date || ''}\n\n`
    + (rows.every(hasNorthboundNet) ? '' : NORTHBOUND_NOTE)
    + table(
      ['排名', '代码', '名称', '收盘价', '涨跌', '市场', '成交额(万元)', '净买入(万元)', '买入(万元)', '卖出(万元)'],
      rows.map(row => [
        ...[row.rank, row.ts_code, row.name, row.close, row.change, MARKETS[row.market_type] ?? row.market_type].map(value => shown(value)),
        inUnit(row.amount, '元', '万元'),
        ...[row.net_amount, row.buy, row.sell].map(value => (hasNorthboundNet(row) ? inUnit(value, '元', '万元') : MISSING)),
      ]),
    )
    + '\n---\n*数据来源: Tushare hsgt_top10*';
}

function formatHsgtMoneyFlow({ data }: TushareResult): string {
  const rows = newestFirst(data);
  const showTurnover = !rows.every(hasNorthboundNet);
  const amounts = (values: readonly unknown[], known: boolean) => values.map(value => (known ? inUnit(value, '百万元', '亿元') : MISSING));
  return '# 沪深港通每日资金流\n\n'
    + (showTurnover ? NORTHBOUND_NOTE : '')
    + table(
      ['日期', '港股通沪(亿)', '港股通深(亿)', '沪股通净买入(亿)', '深股通净买入(亿)', '北向净买入(亿)', '南向资金(亿)',
        ...(showTurnover ? ['沪股通成交额(亿)', '深股通成交额(亿)', '北向成交额(亿)'] : [])],
      rows.map(row => {
        const northbound = [row.hgt, row.sgt, row.north_money];
        return [
          shown(row.trade_date),
          ...amounts([row.ggt_ss, row.ggt_sz], true),
          ...amounts(northbound, hasNorthboundNet(row)),
          ...amounts([row.south_money], true),
          ...(showTurnover ? amounts(northbound, !hasNorthboundNet(row)) : []),
        ];
      }),
    )
    + '\n---\n*数据来源: Tushare moneyflow_hsgt*';
}

// ── 同花顺 ───────────────────────────────────────────────────────────────────

function formatThsStockMoneyFlow({ data }: TushareResult, tsCode?: string): string {
  // net_amount 是全部资金的净流入，net_d5_amount 只算主力
  return `# 同花顺个股资金流${tsCode ? ` — ${tsCode}` : ''}\n\n`
    + table(
      ['日期', '代码', '名称', '最新价', '涨跌幅%', '当日净额(万)', '5日主力净额(万)', '大单净额(万)', '大单占比%', '中单净额(万)', '小单净额(万)'],
      newestFirst(data).map(row => [
        shown(row.trade_date), shown(row.ts_code), shown(row.name), formatNumber(row.latest), formatPercent(row.pct_change),
        formatNumber(row.net_amount), formatNumber(row.net_d5_amount), formatNumber(row.buy_lg_amount), formatPercent(row.buy_lg_amount_rate),
        formatNumber(row.buy_md_amount), formatNumber(row.buy_sm_amount),
      ]),
    )
    + '\n---\n*数据来源: Tushare moneyflow_ths*';
}

function formatThsConceptMoneyFlow({ data }: TushareResult, tsCode?: string): string {
  return `# 同花顺概念资金流${tsCode ? ` — ${tsCode}` : ''}\n\n`
    + table(
      ['日期', '概念代码', '概念', '领涨股', '领涨股最新价', '板块涨跌幅%', '公司数', '领涨股涨跌幅%', '流入资金(亿元)', '流出资金(亿元)', '净额(亿元)'],
      newestFirst(data).map(row => [
        shown(row.trade_date), shown(row.ts_code), shown(row.name), shown(row.lead_stock), formatNumber(row.close_price), formatPercent(row.pct_change),
        shown(row.company_num), formatPercent(row.pct_change_stock), formatNumber(row.net_buy_amount), formatNumber(row.net_sell_amount), formatNumber(row.net_amount),
      ]),
    )
    + '\n---\n*数据来源: Tushare moneyflow_cnt_ths*';
}

// ── 个股、大盘、板块 ─────────────────────────────────────────────────────────

/**
 * moneyflow 给出买卖两边的金额（万元），另外两个接口直接给净额（元）。这里换成同样的字段和单位：
 * net_amount 是主力口径（超大单 + 大单），total_net_amount 是 net_mf_amount（全部单种）。
 * 缺值保持缺失，不当作 0。
 */
function toNetAmounts(row: TushareRow): TushareRow {
  const yuan = (value: unknown) => {
    const amount = parseNumber(value);
    return amount === undefined ? undefined : convertUnit(amount, '万元', '元');
  };
  const net = (size: string) => {
    const [bought, sold] = [yuan(row[`buy_${size}_amount`]), yuan(row[`sell_${size}_amount`])];
    return bought === undefined || sold === undefined ? undefined : bought - sold;
  };
  const [extraLarge, large, medium, small] = ['elg', 'lg', 'md', 'sm'].map(net);
  return {
    ts_code: row.ts_code,
    trade_date: row.trade_date,
    net_amount: extraLarge === undefined || large === undefined ? undefined : extraLarge + large,
    total_net_amount: yuan(row.net_mf_amount),
    buy_elg_amount: extraLarge,
    buy_lg_amount: large,
    buy_md_amount: medium,
    buy_sm_amount: small,
  };
}

function formatMarketFlow(result: TushareResult): string {
  return formatFlow(result, '大盘', 'Tushare · 东方财富 (moneyflow_mkt_dc)', '## 📋 大盘资金流向明细\n\n', [
    ['交易日期', row => shown(row.trade_date)],
    ['上证收盘', row => formatNumber(row.close_sh)],
    ['上证涨跌%', row => formatPercent(row.pct_change_sh)],
    ['深证收盘', row => formatNumber(row.close_sz)],
    ['深证涨跌%', row => formatPercent(row.pct_change_sz)],
    ...MAIN_FORCE_COLUMNS,
    ['净占比%', row => formatPercent(row.net_amount_rate)],
    ...LARGE_ORDER_COLUMNS,
  ]);
}

function formatSectorFlow(result: TushareResult, tsCode?: string): string {
  const latest = newestFirst(result.data)[0];
  const isSingle = new Set(result.data.map(row => row.ts_code)).size === 1;
  const about = !isSingle ? '' : `## 📋 板块基本信息\n\n- 板块代码: ${shown(latest.ts_code)}\n- 板块名称: ${shown(latest.name)}\n- 板块类型: ${shown(latest.content_type)}\n`
    + `${latest.rank ? `- 资金流入排名: 第 ${latest.rank} 名\n` : ''}\n`;
  // 行业、概念、地域各自排名，所以类型要和名称一起列出
  return formatFlow(result, tsCode ? `板块【${latest.name || tsCode}】` : '各板块', 'Tushare · 东方财富 (moneyflow_ind_dc)', '## 📋 板块资金流向明细\n\n', [
    ['交易日期', row => shown(row.trade_date)],
    ['类型', row => shown(row.content_type)],
    ['板块代码', row => shown(row.ts_code)],
    ['板块名称', row => shown(row.name)],
    ['板块涨跌%', row => formatPercent(row.pct_change)],
    ['板块指数', row => formatNumber(row.close)],
    ...MAIN_FORCE_COLUMNS,
    ['净占比%', row => formatPercent(row.net_amount_rate)],
    ...LARGE_ORDER_COLUMNS,
    ...SMALL_ORDER_COLUMNS,
    ['排名', row => shown(row.rank)],
  ], about);
}

function formatStockFlow(result: TushareResult, tsCode?: string): string {
  const data = result.data.map(toNetAmounts);
  const hasManyStocks = new Set(data.map(row => row.ts_code)).size > 1;
  const note = '## 📋 个股资金流向明细\n\n> 说明：主力净流入按「超大单净额 + 大单净额」计算；「全部单种净流入」直接使用 Tushare net_mf_amount，二者不混同。该接口不提供「收盘价 / 涨跌% / 净占比%」字段，故相关列显示为 N/A。\n\n';
  return formatFlow({ ...result, data }, tsCode ? `个股 ${tsCode}` : '全部个股', 'Tushare 标准接口 (moneyflow，沪深A股主动买卖单统计)', note, [
    ['交易日期', row => shown(row.trade_date)],
    ...(hasManyStocks ? [['股票代码', (row: TushareRow) => shown(row.ts_code)] as const] : []),
    ['收盘价', () => MISSING],
    ['涨跌%', () => MISSING],
    ...MAIN_FORCE_COLUMNS,
    ['全部单种净流入(万元)', row => formatMoney(row.total_net_amount)],
    ['净占比%', () => MISSING],
    ...LARGE_ORDER_COLUMNS,
    ...SMALL_ORDER_COLUMNS,
  ]);
}

type Column = readonly [title: string, cell: (row: TushareRow) => string];

const MAIN_FORCE_COLUMNS: readonly Column[] = [
  ['主力净流入(万元)', row => `${flowIcon(row.net_amount)} ${formatMoney(row.net_amount)}`],
];
const LARGE_ORDER_COLUMNS: readonly Column[] = [
  ['超大单净流入(万元)', row => formatMoney(row.buy_elg_amount)],
  ['大单净流入(万元)', row => formatMoney(row.buy_lg_amount)],
];
const SMALL_ORDER_COLUMNS: readonly Column[] = [
  ['中单净流入(万元)', row => formatMoney(row.buy_md_amount)],
  ['小单净流入(万元)', row => formatMoney(row.buy_sm_amount)],
];

const FORMATTERS: Readonly<Record<Exclude<QueryType, 'northbound'>, (result: TushareResult, tsCode?: string) => string>> = {
  market: formatMarketFlow,
  sector: formatSectorFlow,
  stock: formatStockFlow,
  hsgt_flow: formatHsgtMoneyFlow,
  stock_ths: formatThsStockMoneyFlow,
  concept_ths: formatThsConceptMoneyFlow,
};

function formatFlow(
  { data, truncated }: TushareResult,
  target: string,
  source: string,
  heading: string,
  columns: readonly Column[],
  about = '',
): string {
  const rows = newestFirst(data);
  let output = `# 💰 ${target}资金流向数据\n\n${about}`;

  // 数据统计摘要：只对单一标的有意义，不同板块互相重叠，不能相加
  const amounts = rows.map(row => parseNumber(row.net_amount)).filter(value => value !== undefined);
  const days = new Set(rows.map(row => row.trade_date));
  const isSeries = days.size === rows.length;
  if (isSeries && amounts.length > 0) {
    const share = (count: number) => `${count} 天 (${((count / amounts.length) * 100).toFixed(1)}%)`;
    output += `## 📊 统计摘要${truncated ? '（只含已取得的部分）' : ''}\n\n`;
    output += `- 查询时间范围: ${rows[rows.length - 1].trade_date} 至 ${rows[0].trade_date}\n`;
    output += `- 交易天数: ${days.size} 天${amounts.length < days.size ? `，其中 ${days.size - amounts.length} 天没有主力净流入数据` : ''}\n`;
    output += `- 净流入天数: ${share(amounts.filter(amount => amount > 0).length)}\n`;
    output += `- 净流出天数: ${share(amounts.filter(amount => amount < 0).length)}\n`;
    output += `- 累计净流入: ${formatMoney(amounts.reduce((sum, amount) => sum + amount, 0))}\n\n`;
  }

  output += heading + table(columns.map(([title]) => title), rows.map(row => columns.map(([, cell]) => cell(row))));

  if (isSeries) {
    output += `\n## 📈 最近资金流向趋势\n\n`;
    for (const row of rows.slice(0, 5)) {
      const amount = parseNumber(row.net_amount);
      const rate = parseNumber(row.net_amount_rate);
      output += amount === undefined
        ? `${row.trade_date} 主力净流入 ${MISSING}\n`
        : `${row.trade_date} ${flowIcon(amount)} 主力${amount >= 0 ? '净流入' : '净流出'} ${formatMoney(Math.abs(amount))}${rate === undefined ? '' : ` (${Math.abs(rate).toFixed(2)}%)`}\n`;
    }
  }
  return `${output}\n---\n*数据来源: [${source}](https://tushare.pro)*`;
}

/** 输入为元。表头写明万元时，超过十亿的数值改用亿并带单位。 */
function formatMoney(value: unknown): string {
  const yuan = parseNumber(value);
  if (yuan === undefined) return MISSING;
  return Math.abs(yuan) >= 1e9 ? `${convertUnit(yuan, '元', '亿元').toFixed(2)}亿` : `${convertUnit(yuan, '元', '万元').toFixed(2)}万`;
}

function flowIcon(value: unknown): string {
  const amount = parseNumber(value);
  return amount === undefined ? '' : amount >= 0 ? '🟢' : '🔴';
}

function inUnit(value: unknown, from: Unit, to: Unit): string {
  const number = parseNumber(value);
  return number === undefined ? MISSING : convertUnit(number, from, to).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function formatNumber(value: unknown): string {
  return parseNumber(value)?.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) ?? MISSING;
}

function formatPercent(value: unknown): string {
  const number = parseNumber(value);
  return number === undefined ? MISSING : `${number > 0 ? '+' : ''}${number.toFixed(2)}%`;
}
