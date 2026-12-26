import { recordResult } from '../../../toolResult.js';
import { failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { convertUnit, parseNumber } from '../../../utils/units.js';
import {
  callTushare, incompleteNotice, newestDay, newestDayComplete, type TushareQueryOptions, type TushareResult, type TushareRow,
} from '../client.js';
import { MISSING, shown, sumOf, totalOf } from '../figures.js';
import { groupBy, newestFirst } from '../rows.js';

type Args = {
  data_type: string;
  ts_code?: string;
  start_date?: string;
  end_date?: string;
  exchange?: string;
};

interface Dataset {
  readonly api: string;
  readonly fields: string;
  readonly subject: string;
  readonly params: (args: Args) => Record<string, string | undefined>;
  readonly options?: (args: Args) => TushareQueryOptions;
  readonly format: (result: TushareResult, args: Args) => string;
  readonly hint?: string;
}

const DATASETS: Readonly<Record<string, Dataset>> = {
  margin_secs: {
    api: 'margin_secs',
    fields: 'trade_date,ts_code,name,exchange',
    subject: '融资融券标的',
    params: ({ ts_code, exchange }) => ({ ts_code, exchange }),
    // Every security comes back once per day. For the whole list the newest day is the answer.
    options: ({ ts_code }) => (ts_code ? {} : { enough: newestDayComplete }),
    format: formatMarginSecs,
  },
  margin: {
    api: 'margin',
    fields: 'trade_date,exchange_id,rzye,rzmre,rzche,rqye,rqmcl,rzrqye,rqyl',
    subject: '融资融券交易汇总',
    params: ({ exchange }) => ({ exchange_id: exchange }),
    format: formatMarginSummary,
  },
  margin_detail: {
    api: 'margin_detail',
    fields: 'trade_date,ts_code,rzye,rzmre,rqye,rqmcl,rzrqye',
    subject: '融资融券交易明细',
    params: ({ ts_code }) => ({ ts_code }),
    format: formatMarginDetail,
  },
  slb_len_mm: {
    api: 'slb_len_mm',
    fields: 'trade_date,ts_code,name,ope_inv,lent_qnt,cls_inv,end_bal',
    subject: '做市借券交易汇总',
    params: ({ ts_code }) => ({ ts_code }),
    format: formatSlbLenMm,
    hint: '该接口已停止更新，Tushare 文档标注为“停”，只有历史数据。',
  },
};

export const marginTrade = {
  async run(input: Args) {
    try {
      console.log('融资融券数据查询参数:', input);
      const dataset = Object.hasOwn(DATASETS, input.data_type) ? DATASETS[input.data_type] : undefined;
      if (!dataset) throw invalidInput(`参数 data_type 应为 ${Object.keys(DATASETS).join('、')} 之一`);
      const args: Args = {
        ...input,
        ts_code: input.ts_code?.trim().toUpperCase() || undefined,
        exchange: input.exchange?.trim().toUpperCase() || undefined,
        start_date: normalizeOptionalDate(input.start_date, 'start_date'),
        end_date: normalizeOptionalDate(input.end_date, 'end_date'),
      };
      if (!args.start_date) throw invalidInput('请填写 start_date，格式 YYYYMMDD');
      if (args.data_type === 'margin_detail' && !args.ts_code) {
        throw invalidInput('data_type=margin_detail 需要填写 ts_code，如 000001.SZ');
      }
      if (args.data_type === 'margin' && args.ts_code) {
        throw invalidInput('data_type=margin 是交易所汇总，不区分股票。查单只股票请用 data_type=margin_detail；查汇总请去掉 ts_code');
      }

      const { api, fields, subject, params, options, format, hint = '可能是非交易日、数据尚未更新，或代码不在该接口范围内。' } = dataset;
      const { start_date, end_date } = args;
      const result = await callTushare(api, defined({ ...params(args), start_date, end_date }), fields, options?.(args));
      const text = result.data.length
        ? format(result, args)
        : `# ${subject}${args.ts_code ? ` — ${args.ts_code}` : ''}\n\n暂无数据：${period(args)} 没有记录。${hint}`;
      return recordResult(text, result.data.length > 0);
    } catch (error) {
      console.error('融资融券数据查询错误:', error);
      return failed(error, {
        content: [{
          type: 'text',
          text: `查询融资融券数据时发生错误: ${error instanceof Error ? error.message : '未知错误'}`
        }]
      });
    }
  }
};

function defined(params: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1])));
}

const period = ({ start_date, end_date }: Args) => `${start_date} ~ ${end_date ?? '最新'}`;

// 格式化融资融券标的数据。接口每只证券每天一行，数量和占比只按最近一个交易日统计
function formatMarginSecs(result: TushareResult, args: Args): string {
  const latest = newestDay(result);
  let output = `# 📋 融资融券标的股票列表\n\n`;
  output += `📅 查询期间: ${period(args)}\n`;
  if (args.exchange) output += `🏛️ 交易所: ${getExchangeName(args.exchange)}\n`;
  output += `📊 标的数量: ${latest.data.length}只（${latest.date} 当日）\n\n`;
  output += incompleteNotice(latest);

  const counts = new Map<string, number>();
  for (const row of latest.data) counts.set(row.exchange || '未知', (counts.get(row.exchange || '未知') ?? 0) + 1);
  output += `## 📈 按交易所统计（${latest.date}）\n\n`;
  output += `| 交易所 | 标的数量 | 占比 |\n`;
  output += `|--------|----------|------|\n`;
  for (const [exchange, count] of counts) {
    output += `| ${getExchangeName(exchange)} | ${count}只 | ${((count / latest.data.length) * 100).toFixed(2)}% |\n`;
  }

  // 查单只证券时列出每一天；查全部时列最近一天
  const listed = args.ts_code ? newestFirst(result.data) : latest.data;
  const displayData = listed.slice(0, 50);
  output += `\n## 📋 详细标的列表 (前${displayData.length}条)\n\n`;
  output += `| 代码 | 名称 | 交易所 | 交易日期 |\n`;
  output += `|------|------|--------|----------|\n`;
  for (const row of displayData) {
    output += `| ${shown(row.ts_code)} | ${shown(row.name)} | ${getExchangeName(row.exchange)} | ${shown(row.trade_date)} |\n`;
  }
  if (listed.length > displayData.length) output += `\n*显示前${displayData.length}条记录，共${listed.length}条数据*\n`;
  return output;
}

const AMOUNT_FIELDS = ['rzye', 'rzmre', 'rzche', 'rqye', 'rqmcl', 'rqyl', 'rzrqye'] as const;
type Day = { date: string; exchanges: string[]; missing: string[] } & Record<(typeof AMOUNT_FIELDS)[number], number | undefined>;

/** 沪深两市从 2010 年开通两融起都有数据，所以最早一天至少要有这两家才算齐。 */
const CORE_EXCHANGES = ['SSE', 'SZSE'];

/**
 * 接口按交易所分行返回，先按日期合并，最新的在前。深交所和北交所周五的数据要到下周一上午才公布，
 * 之前有而当天没有的交易所就是还没公布，这一天的合计不能当作全市场。
 */
function mergeExchanges(data: readonly TushareRow[], exchange?: string): Day[] {
  // 从最早一天往后推，缺过的交易所一直等到它重新出现
  let expected = exchange ? [exchange] : CORE_EXCHANGES;
  const dates = [...groupBy(newestFirst(data), row => row.trade_date)].reverse();
  return dates.map(([date, rows]) => {
    const present = rows.map(row => String(row.exchange_id));
    const missing = expected.filter(id => !present.includes(id));
    expected = [...present, ...missing];
    return {
      date,
      exchanges: present.map(getExchangeName),
      missing: missing.map(getExchangeName),
      ...Object.fromEntries(AMOUNT_FIELDS.map(field => [field, totalOf(rows.map(row => row[field]))])),
    } as Day;
  }).reverse();
}

// 格式化融资融券交易汇总数据
function formatMarginSummary(result: TushareResult, args: Args): string {
  const { data, truncated } = result;
  const days = mergeExchanges(data, args.exchange);
  const complete = days.filter(day => day.missing.length === 0);
  const latest = complete[0] ?? days[0];

  let output = `# 💰 ${args.exchange ? `${getExchangeName(args.exchange)} ` : ''}融资融券交易汇总\n\n`;
  output += `📅 查询期间: ${period(args)}\n`;
  output += `📊 数据条数: ${data.length}条\n\n`;
  output += incompleteNotice(result);
  for (const day of days.filter(item => item.missing.length > 0)) {
    output += `> ⚠️ ${day.date} 只有${day.exchanges.join('、')}的数据，缺${day.missing.join('、')}（通常是尚未公布），${day === latest ? '以下不是全市场合计' : '未计入最新概览和期间统计'}。\n\n`;
  }

  output += `## 📈 最新数据概览 (${latest.date})\n\n`;
  output += `| 项目 | 金额/数量 | 说明 |\n`;
  output += `|------|----------|------|\n`;
  output += `| 🏛️ 交易所 | ${latest.exchanges.join('、')} | ${latest.missing.length ? `缺${latest.missing.join('、')}` : '各交易所合计'} |\n`;
  output += `| 💼 融资余额 | ${withUnit(latest.rzye, '元')} | 当日融资买入后的余额 |\n`;
  output += `| 📊 融券余额 | ${withUnit(latest.rqye, '元')} | 当日融券卖出后的余额 |\n`;
  output += `| 📦 融券余量 | ${withUnit(latest.rqyl, '股')} | 当日融券余量 |\n`;
  output += `| 💰 融资融券余额 | ${withUnit(latest.rzrqye, '元')} | 融资余额 + 融券余额 |\n\n`;

  if (complete.length) {
    output += `## 📊 期间统计汇总（${complete.length} 个交易日${truncated ? '，只含已取得的部分' : ''}）\n\n`;
    output += `| 项目 | 累计金额/数量 | 日均金额/数量 |\n`;
    output += `|------|-------------|-------------|\n`;
    for (const [label, field, unit] of [['💵 融资买入额', 'rzmre', '元'], ['💸 融资偿还额', 'rzche', '元'], ['📈 融券卖出量', 'rqmcl', '股']] as const) {
      const values = complete.map(day => day[field]).filter(value => value !== undefined);
      const total = sumOf(values);
      const gap = values.length && values.length < complete.length ? `（${complete.length - values.length} 天缺数据）` : '';
      output += `| ${label} | ${withUnit(total, unit)}${gap} | ${withUnit(total === undefined ? undefined : total / values.length, unit)} |\n`;
    }
  }

  const displayDays = days.slice(0, 10);
  output += `\n## 📋 详细交易记录 (最近${displayDays.length}个交易日)\n\n`;
  output += `| 交易日期 | 交易所 | 融资余额(万元) | 融资买入(万元) | 融资偿还(万元) | 融券余额(万元) | 融券卖出量(股) | 融券余量(股) | 两融余额(万元) |\n`;
  output += `|---------|--------|--------------|--------------|--------------|--------------|---------------|-------------|--------------|\n`;
  for (const day of displayDays) {
    const exchanges = `${day.exchanges.join('、')}${day.missing.length ? `（缺${day.missing.join('、')}）` : ''}`;
    output += `| ${day.date} | ${exchanges} | ${toWan(day.rzye)} | ${toWan(day.rzmre)} | ${toWan(day.rzche)} | ${toWan(day.rqye)} | ${shares(day.rqmcl)} | ${shares(day.rqyl)} | ${toWan(day.rzrqye)} |\n`;
  }
  return output;
}

// 格式化融资融券交易明细数据
function formatMarginDetail(result: TushareResult, args: Args): string {
  const rows = newestFirst(result.data);
  const displayData = rows.slice(0, 20);
  let output = `# 📊 ${args.ts_code} 融资融券交易明细\n\n`;
  output += `📅 查询期间: ${period(args)}\n`;
  output += `📊 数据条数: ${rows.length}条\n\n`;
  output += incompleteNotice(result);
  output += `## 📋 交易明细记录 (最近${displayData.length}个交易日)\n\n`;
  output += `| 交易日期 | 融资余额(万元) | 融资买入(万元) | 融券余额(万元) | 融券卖出量 | 融资融券余额(万元) |\n`;
  output += `|---------|--------------|--------------|--------------|----------|----------------|\n`;
  for (const row of displayData) {
    output += `| ${shown(row.trade_date)} | ${toWan(row.rzye)} | ${toWan(row.rzmre)} | ${toWan(row.rqye)} | ${shares(row.rqmcl)} | ${toWan(row.rzrqye)} |\n`;
  }
  if (rows.length > displayData.length) output += `\n*显示最近${displayData.length}条记录，共${rows.length}条数据*\n`;
  return output;
}

// 格式化做市借券交易汇总数据
function formatSlbLenMm(result: TushareResult, args: Args): string {
  const rows = newestFirst(result.data);
  let output = `# 🏦 做市借券交易汇总\n\n`;
  output += `📅 查询期间: ${period(args)}\n`;
  if (args.ts_code) output += `📈 股票代码: ${args.ts_code}\n`;
  output += `📊 数据条数: ${rows.length}条\n\n`;
  output += incompleteNotice(result);

  // 余量和余额是时点数，只能取首末两天；融出数量是流量，可以累加。没有融出的证券，接口返回空值
  const lastDate = rows[0].trade_date;
  const firstDate = rows[rows.length - 1].trade_date;
  const on = (date: string, field: string) => sumOf(rows.filter(row => row.trade_date === date).map(row => row[field]));

  output += `## 📊 汇总统计${result.truncated ? '（只含已取得的部分）' : ''}\n\n`;
  output += `| 项目 | 数量/金额 |\n`;
  output += `|------|----------|\n`;
  output += `| 📦 期初余量（${firstDate}） | ${withUnit(on(firstDate, 'ope_inv'), '万股')} |\n`;
  output += `| 🔄 期间融出数量 | ${withUnit(sumOf(rows.map(row => row.lent_qnt)), '万股')} |\n`;
  output += `| 📦 期末余量（${lastDate}） | ${withUnit(on(lastDate, 'cls_inv'), '万股')} |\n`;
  output += `| 💰 期末余额（${lastDate}） | ${withUnit(on(lastDate, 'end_bal'), '万元')} |\n\n`;

  const displayData = rows.slice(0, 15);
  output += `## 📋 详细交易记录 (前${displayData.length}条)\n\n`;
  output += `| 交易日期 | 股票代码 | 股票名称 | 期初余量(万股) | 融出数量(万股) | 期末余量(万股) | 期末余额(万元) |\n`;
  output += `|---------|----------|----------|--------------|--------------|--------------|----------------|\n`;
  for (const row of displayData) {
    const [opening, lent, closing, balance] = [row.ope_inv, row.lent_qnt, row.cls_inv, row.end_bal].map(value => parseNumber(value)?.toFixed(2));
    output += `| ${shown(row.trade_date)} | ${shown(row.ts_code)} | ${shown(row.name)} | ${opening ?? MISSING} | ${lent ?? '-'} | ${closing ?? MISSING} | ${balance ?? MISSING} |\n`;
  }
  if (rows.length > displayData.length) output += `\n*显示前${displayData.length}条记录，共${rows.length}条数据*\n`;

  output += `\n## 📝 数据说明\n\n`;
  output += `- **期初余量**: 交易日开始时的借券余量\n`;
  output += `- **融出数量**: 当日新增的借券数量，“-”表示当日没有融出\n`;
  output += `- **期末余量**: 交易日结束时的借券余量\n`;
  output += `- **期末余额**: 期末借券余量对应的市值金额\n`;
  return output;
}

const EXCHANGE_NAMES: Readonly<Record<string, string>> = { SSE: '上交所', SZSE: '深交所', BSE: '北交所' };

function getExchangeName(exchange: unknown): string {
  return EXCHANGE_NAMES[String(exchange)] ?? shown(exchange);
}

function toWan(value: unknown): string {
  const yuan = parseNumber(value);
  return yuan === undefined ? MISSING : convertUnit(yuan, '元', '万元').toFixed(2);
}

/** 大数换成万或亿；原单位已经带“万”时先还原，避免出现“3.2万万股”。 */
function withUnit(value: unknown, unit: '元' | '股' | '万元' | '万股'): string {
  const number = parseNumber(value);
  if (number === undefined) return MISSING;
  const base = unit.endsWith('元') ? '元' : '股';
  for (const larger of [`亿${base}`, `万${base}`] as const) {
    const converted = convertUnit(number, unit, larger);
    if (Math.abs(converted) >= 1) return `${Number(converted.toFixed(2))}${larger}`;
  }
  return `${convertUnit(number, unit, base).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}${base}`;
}

/** 表头已经写明单位是股。 */
const shares = (value: unknown) => withUnit(value, '股').replace(/股$/, '');
