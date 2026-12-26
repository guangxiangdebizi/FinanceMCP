import { recordResult } from '../../../toolResult.js';
import { describeFailure, failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { convertUnit, parseNumber, type Unit } from '../../../utils/units.js';
import { callTushare, incompleteNotice, type TushareResult, type TushareRow } from '../client.js';
import { shanghaiToday } from '../dates.js';
import { MISSING, shown } from '../figures.js';
import { newestFirst } from '../rows.js';
import { normalizeIssueSize } from '../units.js';

type Args = {
  ts_code?: string;
  data_type: string;
  start_date?: string;
  end_date?: string;
  period?: string;
};

const BASIC_FIELDS = 'ts_code,bond_full_name,bond_short_name,cb_code,cb_type,stk_code,stk_short_name,maturity,par,issue_price,issue_size,remain_size,value_date,maturity_date,rate_type,coupon_rate,add_rate,pay_per_year,list_date,delist_date,exchange,conv_start_date,conv_end_date,conv_stop_date,first_conv_price,conv_price,rate_clause,put_clause,maturity_call_price,call_clause,reset_clause,conv_clause,guarantor,guarantee_type,issue_rating,newest_rating,rating_comp';
const ISSUE_FIELDS = 'ts_code,ann_date,res_ann_date,plan_issue_size,issue_size,issue_price,issue_type,issue_cost,onl_code,onl_name,onl_date,onl_size,onl_pch_vol,onl_pch_num,onl_pch_excess,onl_winning_rate,shd_ration_code,shd_ration_name,shd_ration_date,shd_ration_record_date,shd_ration_pay_date,shd_ration_price,shd_ration_ratio,shd_ration_size,shd_ration_vol,shd_ration_num,shd_ration_excess,offl_size,offl_deposit,offl_pch_vol,offl_pch_num,offl_pch_excess,offl_winning_rate,lead_underwriter,lead_underwriter_vol';

/** Data types that describe one bond and come from one interface. */
interface BondDataset {
  readonly api: string;
  readonly fields: string;
  readonly subject: string;
  readonly params?: (args: Args) => Record<string, string>;
  readonly dateField: string;
  readonly format: (rows: readonly TushareRow[], code: string) => string;
}

const BOND_DATASETS: Readonly<Record<string, BondDataset>> = {
  call: {
    api: 'cb_call', subject: '强赎数据', dateField: 'ann_date',
    fields: 'ts_code,call_type,is_call,ann_date,call_date,call_price,call_price_tax,call_vol,call_amount,payment_date,call_reg_date',
    format: formatCbCall,
  },
  conversion: {
    api: 'cb_share', subject: '转股数据', dateField: 'publish_date',
    fields: 'ts_code,bond_short_name,publish_date,end_date,issue_size,convert_price_initial,convert_price,convert_val,convert_vol,convert_ratio,acc_convert_val,acc_convert_vol,acc_convert_ratio,remain_size,total_shares',
    format: formatCbShare,
  },
  rate: {
    api: 'cb_rate', subject: '票面利率数据', dateField: 'rate_start_date',
    fields: 'ts_code,rate_freq,coupon_rate,rate_start_date,rate_end_date',
    format: formatCbRate,
  },
  rating: {
    api: 'cb_rating', subject: '评级数据', dateField: 'rating_date',
    fields: 'ts_code,ann_date,rating_date,rating_com_name,rating_way,rating_type,rating,rating_outlook',
    format: formatCbRating,
  },
  holders: {
    api: 'top10_cb_holders', subject: '十大持有人数据', dateField: 'end_date',
    fields: 'ts_code,end_date,holder_rank,holder_name,hold_amount,hold_ratio',
    params: ({ period, start_date, end_date }): Record<string, string> => (
      period ? { period } : { ...(start_date && { start_date }), ...(end_date && { end_date }) }
    ),
    format: formatCbHolders,
  },
};
const DATA_TYPES = ['issue', 'info', ...Object.keys(BOND_DATASETS)];

export const convertibleBond = {
  async run(input: Args) {
    try {
      console.log('可转债数据查询参数:', input);
      const args: Args = {
        data_type: input.data_type,
        ts_code: input.ts_code?.trim().toUpperCase() || undefined,
        start_date: normalizeOptionalDate(input.start_date, 'start_date'),
        end_date: normalizeOptionalDate(input.end_date, 'end_date'),
        period: normalizeOptionalDate(input.period, 'period'),
      };
      if (!DATA_TYPES.includes(args.data_type)) throw invalidInput(`参数 data_type 应为 ${DATA_TYPES.join('、')} 之一`);

      const dataset = Object.hasOwn(BOND_DATASETS, args.data_type) ? BOND_DATASETS[args.data_type] : undefined;
      if (!dataset) return await issueReport(args);

      if (!args.ts_code) throw invalidInput(`data_type=${args.data_type} 需要填写 ts_code（可转债代码），如 110072.SH`);
      const result = await callTushare(dataset.api, { ts_code: args.ts_code, ...dataset.params?.(args) }, dataset.fields);
      const text = result.data.length
        ? withNotice(dataset.format(result.data, args.ts_code), incompleteNotice(result, dataset.dateField))
        : `# 可转债${dataset.subject} — ${args.ts_code}\n\n暂无数据：没有这只可转债的${dataset.subject}，请确认代码。`;
      return recordResult(text, result.data.length > 0);
    } catch (error) {
      console.error('可转债数据查询错误:', error);
      return failed(error, {
        content: [{
          type: 'text',
          text: `查询可转债数据时发生错误: ${error instanceof Error ? error.message : '未知错误'}`
        }]
      });
    }
  }
};

/** Puts the notice under the title. */
const withNotice = (text: string, notice: string) => text.replace('\n\n', () => `\n\n${notice}`);

// ── 基础信息与发行 ───────────────────────────────────────────────────────────

interface Section {
  readonly title: string;
  readonly dateField: string;
  readonly load: (args: Args) => Promise<TushareResult>;
  readonly format: (rows: readonly TushareRow[]) => string;
}

const SECTIONS: Readonly<Record<'basic' | 'issue', Section>> = {
  basic: {
    title: '可转债基础信息', dateField: 'list_date', format: formatBasicInfo,
    load: ({ ts_code }) => callTushare('cb_basic', ts_code ? { ts_code } : {}, BASIC_FIELDS),
  },
  issue: {
    title: '可转债发行数据', dateField: 'ann_date', format: formatIssueInfo,
    load: args => callTushare('cb_issue', { ...(args.ts_code && { ts_code: args.ts_code }), ...announcedIn(args) }, ISSUE_FIELDS),
  },
};

/**
 * One bond has one issue, whatever its year, so its dates are only filtered when
 * the caller asks. A list without dates covers the year of its end and the one before.
 */
function announcedIn({ ts_code, start_date, end_date }: Args): Record<string, string> {
  if (ts_code) return { ...(start_date && { start_date }), ...(end_date && { end_date }) };
  const end = end_date ?? `${shanghaiToday().slice(0, 4)}1231`;
  return { start_date: start_date ?? `${Number(end.slice(0, 4)) - 1}0101`, end_date: end };
}

async function issueReport(args: Args) {
  const sections = args.data_type === 'info' ? [SECTIONS.basic, SECTIONS.issue] : [SECTIONS.issue];
  const answers = await Promise.allSettled(sections.map(section => section.load(args)));
  const refused = answers.find(answer => answer.status === 'rejected');
  const hasRows = answers.some(answer => answer.status === 'fulfilled' && answer.value.data.length > 0);
  if (refused && !hasRows) throw refused.reason;

  let output = ` 🪙 可转债数据报告${args.ts_code ? ` - ${args.ts_code}` : ''}\n\n`;
  output += `📅 查询时间: ${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}\n\n`;
  if (args.data_type === 'info') {
    output += `> ⚠️ 提示：data_type=info 已废弃，建议改用 data_type=call（强赎）或 data_type=conversion（转股）获取更精确的数据。\n\n`;
  }
  if (!args.ts_code) {
    const { start_date, end_date } = announcedIn(args);
    output += `发行数据的公告日期范围: ${start_date} 至 ${end_date}\n\n`;
  }
  const text = output + sections.map(({ title, dateField, format }, index) => {
    const answer = answers[index];
    // 一部分没取到时说明原因，已经取到的部分照常给出
    if (answer.status === 'rejected') return ` 📊 ${title}\n\n这一部分没有取到：${describeFailure(answer.reason)?.reason ?? '原因未知'}。\n\n`;
    const { data } = answer.value;
    if (!data.length) return ` 📊 ${title}\n\n没有找到记录。\n\n`;
    return ` 📊 ${title} (${data.length}条记录)\n\n${incompleteNotice(answer.value, dateField)}${format(data)}`;
  }).join('\n---\n\n');
  return recordResult(text, hasRows);
}

type Line = readonly [label: string, value: (row: TushareRow) => string | undefined];

/** Lists what the row holds. A zero is a value and is listed; only missing fields are left out. */
function describe(row: TushareRow, lines: readonly Line[]): string {
  return lines.map(([label, value]) => {
    const text = value(row);
    return text === undefined ? '' : `${label}: ${text}\n`;
  }).join('');
}

const text = (field: string, suffix = '') => (row: TushareRow) => (shown(row[field]) === MISSING ? undefined : `${row[field]}${suffix}`);
const date = (field: string) => (row: TushareRow) => (row[field] ? formatDate(row[field]) : undefined);
const number = (field: string, suffix = '') => (row: TushareRow) => {
  const value = parseNumber(row[field]);
  return value === undefined ? undefined : `${formatNumber(value)}${suffix}`;
};
const converted = (field: string, from: Unit, to: Unit) => (row: TushareRow) => {
  const value = parseNumber(row[field]);
  return value === undefined ? undefined : `${formatNumber(convertUnit(value, from, to))}${to}`;
};
const issueSize = (field: string) => (row: TushareRow) => {
  const size = normalizeIssueSize(row[field]);
  return size === undefined ? undefined : `${formatNumber(size)}亿元`;
};
/** 中签率常在万分之一以下，按两位小数会变成 0%，所以保留有效数字。 */
const winningRate = (field: string) => (row: TushareRow) => {
  const rate = parseNumber(row[field]);
  return rate === undefined ? undefined : `${rate.toLocaleString('zh-CN', { maximumSignificantDigits: 4 })}%`;
};
const percent = (field: string) => (row: TushareRow) => (parseNumber(row[field]) === undefined ? undefined : formatPercent(row[field]));

const BASIC_LINES: readonly Line[] = [
  ['🏢 正股信息', row => (row.stk_code && row.stk_short_name ? `${row.stk_short_name} (${row.stk_code})` : undefined)],
  ['💰 票面价值', number('par', '元')],
  ['💵 发行价格', number('issue_price', '元')],
  ['📊 发行规模', converted('issue_size', '元', '亿元')],
  ['📦 存续规模', converted('remain_size', '元', '亿元')],
  ['⏰ 存续期限', text('maturity', '年')],
  ['📅 起息日期', date('value_date')],
  ['🏁 到期日期', date('maturity_date')],
  ['📈 上市日期', date('list_date')],
  ['📉 摘牌日期', date('delist_date')],
  ['🏛️ 交易市场', text('exchange')],
  ['🔄 转股开始', date('conv_start_date')],
  ['🔚 转股结束', date('conv_end_date')],
  ['💲 初始转股价', number('first_conv_price', '元/股')],
  ['💲 当前转股价', number('conv_price', '元/股')],
  ['📋 利率条款', text('rate_clause')],
  ['🔄 回售条款', text('put_clause')],
  ['🚨 赎回条款', text('call_clause')],
];

const ISSUE_LINES: readonly Line[] = [
  ['📢 发行公告日', date('ann_date')],
  ['📊 发行结果公告日', date('res_ann_date')],
  ['📋 计划发行总额', issueSize('plan_issue_size')],
  ['💰 实际发行总额', issueSize('issue_size')],
  ['💵 发行价格', number('issue_price', '元')],
  ['🏷️ 发行方式', text('issue_type')],
  ['💸 发行费用', number('issue_cost', '元')],
];

/** Shown only when the row says this channel was used. */
const ISSUE_CHANNELS: ReadonlyArray<{ heading: string; used: (row: TushareRow) => boolean; lines: readonly Line[] }> = [
  {
    heading: '🌐 网上发行信息:', used: row => Boolean(row.onl_code && row.onl_name),
    lines: [
      ['- 申购代码', row => `${row.onl_code} (${row.onl_name})`],
      ['- 发行日期', date('onl_date')],
      ['- 发行总额', number('onl_size', '张')],
      ['- 有效申购', number('onl_pch_vol', '张')],
      ['- 申购户数', number('onl_pch_num', '户')],
      ['- 超额认购', number('onl_pch_excess', '倍')],
      ['- 中签率', winningRate('onl_winning_rate')],
    ],
  },
  {
    heading: '👥 老股东配售信息:', used: row => Boolean(row.shd_ration_code && row.shd_ration_name),
    lines: [
      ['- 配售代码', row => `${row.shd_ration_code} (${row.shd_ration_name})`],
      ['- 配售日期', date('shd_ration_date')],
      ['- 股权登记日', date('shd_ration_record_date')],
      ['- 缴款日', date('shd_ration_pay_date')],
      ['- 配售价格', number('shd_ration_price', '元')],
      ['- 配售比例', number('shd_ration_ratio')],
      ['- 配售数量', number('shd_ration_size', '张')],
      ['- 有效申购', number('shd_ration_vol', '张')],
      ['- 申购户数', number('shd_ration_num', '户')],
      ['- 超额认购', number('shd_ration_excess', '倍')],
    ],
  },
  {
    heading: '🏢 网下发行信息:', used: row => Boolean(parseNumber(row.offl_size)),
    lines: [
      ['- 发行总额', number('offl_size', '张')],
      ['- 定金比例', percent('offl_deposit')],
      ['- 有效申购', number('offl_pch_vol', '张')],
      ['- 申购户数', number('offl_pch_num', '户')],
      ['- 超额认购', number('offl_pch_excess', '倍')],
      ['- 中签率', winningRate('offl_winning_rate')],
    ],
  },
  {
    heading: '🏦 承销信息:', used: row => Boolean(row.lead_underwriter),
    lines: [
      ['- 主承销商', text('lead_underwriter')],
      ['- 包销数量', number('lead_underwriter_vol', '张')],
    ],
  },
];

function formatBasicInfo(rows: readonly TushareRow[]): string {
  return rows.map((row, index) => (
    ` ${index + 1}. ${row.bond_short_name || '未知可转债'} (${row.ts_code})\n\n${describe(row, BASIC_LINES)}\n`
  )).join('---\n\n');
}

function formatIssueInfo(rows: readonly TushareRow[]): string {
  return rows.map((row, index) => {
    const channels = ISSUE_CHANNELS.filter(channel => channel.used(row)).map(({ heading, lines }) => `\n${heading}\n${describe(row, lines)}`);
    return ` ${index + 1}. 发行信息 (${row.ts_code})\n\n${describe(row, ISSUE_LINES)}${channels.join('')}\n`;
  }).join('---\n\n');
}

// ── 单只可转债的专项数据 ─────────────────────────────────────────────────────

function formatCbCall(rows: readonly TushareRow[], code: string): string {
  let output = `# 🔔 可转债强赎数据 — ${code}\n\n`;
  output += `| 公告日 | 赎回类型 | 赎回状态 | 赎回日 | 含税价(元/张) | 扣税价(元/张) | 赎回量(张) | 赎回金额(万元) | 付款日 | 登记日 |\n`;
  output += `|--------|----------|----------|--------|---------------|---------------|-----------|----------------|--------|--------|\n`;
  for (const row of rows) {
    output += `| ${[row.ann_date, row.call_type, row.is_call, row.call_date, row.call_price, row.call_price_tax, row.call_vol, row.call_amount, row.payment_date, row.call_reg_date].map(value => shown(value)).join(' | ')} |\n`;
  }
  return `${output}\n---\n*数据来源: Tushare cb_call*`;
}

function formatCbShare(rows: readonly TushareRow[], code: string): string {
  const inUnit = (value: unknown, to: Unit) => {
    const yuan = parseNumber(value);
    return yuan === undefined ? MISSING : formatNumber(convertUnit(yuan, '元', to));
  };
  let output = `# 🔄 可转债转股数据 — ${code}\n\n`;
  output += `| 公告日 | 截止日 | 转股价 | 本次转股金额(万元) | 本次转股量(股) | 本次转股比例% | 累计转股金额(万元) | 累计转股量(股) | 剩余规模(亿元) |\n`;
  output += `|--------|--------|--------|--------------------|----------------|---------------|--------------------|----------------|----------------|\n`;
  for (const row of rows) {
    output += `| ${shown(row.publish_date)} | ${shown(row.end_date)} | ${shown(row.convert_price)} | ${inUnit(row.convert_val, '万元')} | ${shown(row.convert_vol)} | ${shown(row.convert_ratio)} | ${inUnit(row.acc_convert_val, '万元')} | ${shown(row.acc_convert_vol)} | ${inUnit(row.remain_size, '亿元')} |\n`;
  }
  return `${output}\n---\n*数据来源: Tushare cb_share*`;
}

function formatCbRate(rows: readonly TushareRow[], code: string): string {
  let output = `# 可转债票面利率 — ${code}\n\n`;
  output += `| 起息日 | 结束日 | 付息频率(次/年) | 票面利率% |\n`;
  output += `|--------|--------|----------------|----------|\n`;
  for (const row of newestFirst(rows, 'rate_start_date').reverse()) {
    output += `| ${formatDate(row.rate_start_date)} | ${formatDate(row.rate_end_date)} | ${shown(row.rate_freq)} | ${formatPercent(row.coupon_rate)} |\n`;
  }
  return `${output}\n---\n*数据来源: Tushare cb_rate*`;
}

function formatCbRating(rows: readonly TushareRow[], code: string): string {
  const ratedOn = (row: TushareRow) => String(row.rating_date || row.ann_date || '');
  let output = `# 可转债评级历史 — ${code}\n\n`;
  output += `| 评级日 | 公告日 | 评级机构 | 评级方式 | 评级类型 | 评级 | 展望 |\n`;
  output += `|--------|--------|----------|----------|----------|------|------|\n`;
  for (const row of [...rows].sort((a, b) => ratedOn(b).localeCompare(ratedOn(a)))) {
    output += `| ${formatDate(row.rating_date)} | ${formatDate(row.ann_date)} | ${[row.rating_com_name, row.rating_way, row.rating_type, row.rating, row.rating_outlook].map(value => shown(value)).join(' | ')} |\n`;
  }
  return `${output}\n---\n*数据来源: Tushare cb_rating*`;
}

function formatCbHolders(rows: readonly TushareRow[], code: string): string {
  const rank = (row: TushareRow) => parseNumber(row.holder_rank) ?? 99;
  const sorted = [...rows].sort((a, b) => String(b.end_date ?? '').localeCompare(String(a.end_date ?? '')) || rank(a) - rank(b));
  let output = `# 可转债前十大持有人 — ${code}\n\n`;
  output += `| 报告期 | 排名 | 持有人 | 持有数量(万张) | 持有比例% |\n`;
  output += `|--------|------|--------|----------|----------|\n`;
  for (const row of sorted) {
    output += `| ${formatDate(row.end_date)} | ${shown(row.holder_rank)} | ${shown(row.holder_name)} | ${formatNumber(row.hold_amount)} | ${formatPercent(row.hold_ratio)} |\n`;
  }
  return `${output}\n---\n*数据来源: Tushare top10_cb_holders*`;
}

function formatNumber(value: unknown): string {
  return parseNumber(value)?.toLocaleString('zh-CN', { maximumFractionDigits: 4 }) ?? '-';
}

function formatPercent(value: unknown): string {
  const number = parseNumber(value);
  return number === undefined ? '-' : `${number.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}%`;
}

function formatDate(value: unknown): string {
  const date = shown(value);
  return /^\d{8}$/.test(date) ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}` : date;
}
