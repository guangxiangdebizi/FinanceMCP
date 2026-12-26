import { recordResult } from '../../../toolResult.js';
import { failed } from '../../../utils/failure.js';
import {
  InvalidToolInputError,
  MACRO_INDICATORS,
  normalizeEnumInput,
  normalizeOptionalDate,
} from '../../../utils/inputValidation.js';
import { ProviderError } from '../../types.js';
import { callTushare, incompleteNotice, TushareApiError, type TushareResult, type TushareRow } from '../client.js';
import { dateWindow, shanghaiToday } from '../dates.js';
import { shown } from '../figures.js';

/** How an interface names its periods, and how far back a request without a start date goes. */
const PERIODS = {
  day: { field: 'date', params: ['start_date', 'end_date'], length: { days: 30 }, encode: (date: string) => date },
  month: { field: 'month', params: ['start_m', 'end_m'], length: { months: 12 }, encode: (date: string) => date.slice(0, 6) },
  quarter: {
    field: 'quarter', params: ['start_q', 'end_q'], length: { months: 24 },
    encode: (date: string) => `${date.slice(0, 4)}Q${Math.ceil(Number(date.slice(4, 6)) / 3)}`,
  },
} as const;

interface Indicator {
  readonly title: string;
  readonly api: string;
  /** Tried only when the upstream does not know `api`. */
  readonly alias?: string;
  readonly period: keyof typeof PERIODS;
  readonly fields: readonly string[];
  readonly params?: Readonly<Record<string, string>>;
  /** The series ended on this day, so a request without dates goes back from here. */
  readonly ended?: string;
  readonly note?: string;
  readonly render: (rows: readonly TushareRow[]) => string;
}

const percent = (value: unknown) => shown(value, '%');

/** One text block per row, separated by a rule. */
const blocks = (render: (row: TushareRow) => string) => (rows: readonly TushareRow[]) => rows.map(render).join('\n---\n\n');

const TENORS: Readonly<Record<string, string>> = {
  on: '隔夜', '1w': '1周', '2w': '2周', '1m': '1月', '2m': '2月', '3m': '3月', '6m': '6月', '9m': '9月', '12m': '12月', '1y': '1年', '5y': '5年',
};

/** 利率表：每个期限一项。 */
function rates(title: string, api: string, tenors: readonly string[], extra: Partial<Indicator> = {}): Indicator {
  return {
    title, api, period: 'day',
    fields: ['date', ...tenors],
    render: blocks(row => (
      ` ${formatDate(row.date)}${row.curr_type ? ` (${row.curr_type})` : ''}\n${tenors.map(tenor => `${TENORS[tenor]}: ${percent(row[tenor])}  `).join('')}\n`
    )),
    ...extra,
  };
}

const QUOTE_TENORS = ['on', '1w', '2w', '1m', '3m', '6m', '9m', '1y'];
const LIBOR_TENORS = ['on', '1w', '1m', '2m', '3m', '6m', '12m'];

const PPI_GROUPS: ReadonlyArray<readonly [heading: string, items: ReadonlyArray<readonly [label: string, prefix: string]>]> = [
  [' 📊 全部工业品PPI', [['', 'ppi']]],
  [' 🏭 生产资料PPI', [['- 总体: ', 'ppi_mp'], ['- 采掘业: ', 'ppi_mp_qm'], ['- 原料业: ', 'ppi_mp_rm'], ['- 加工业: ', 'ppi_mp_p']]],
  [' 🛍️ 生活资料PPI', [['- 总体: ', 'ppi_cg'], ['- 食品类: ', 'ppi_cg_f'], ['- 衣着类: ', 'ppi_cg_c'], ['- 一般日用品类: ', 'ppi_cg_adu'], ['- 耐用消费品类: ', 'ppi_cg_dcg']]],
];

const PMI_FIELDS: ReadonlyArray<readonly [name: string, field: string]> = [
  ['制造业PMI', 'pmi010000'],
  ['大型企业PMI', 'pmi010100'],
  ['中型企业PMI', 'pmi010200'],
  ['小型企业PMI', 'pmi010300'],
  ['生产指数', 'pmi010400'],
  ['新订单指数', 'pmi010500'],
  ['供应商配送时间指数', 'pmi010600'],
  ['原材料库存指数', 'pmi010700'],
  ['从业人员指数', 'pmi010800'],
  ['新出口订单指数', 'pmi010900'],
  ['进口指数', 'pmi011000'],
  ['采购量指数', 'pmi011100'],
  ['主要原材料购进价格指数', 'pmi011200'],
  ['出厂价格指数', 'pmi011300'],
  ['产成品库存指数', 'pmi011400'],
  ['在手订单指数', 'pmi011500'],
  ['生产经营活动预期指数', 'pmi011600'],
  ['装备制造业PMI', 'pmi011700'],
  ['高技术制造业PMI', 'pmi011800'],
  ['基础原材料制造业PMI', 'pmi011900'],
  ['消费品制造业PMI', 'pmi012000'],
  ['非制造业商务活动指数', 'pmi020100'],
  ['建筑业商务活动指数', 'pmi020101'],
  ['服务业商务活动指数', 'pmi020102'],
  ['非制造业新订单指数', 'pmi020200'],
  ['建筑业新订单指数', 'pmi020201'],
  ['服务业新订单指数', 'pmi020202'],
  ['非制造业投入品价格指数', 'pmi020300'],
  ['建筑业投入品价格指数', 'pmi020301'],
  ['服务业投入品价格指数', 'pmi020302'],
  ['非制造业销售价格指数', 'pmi020400'],
  ['建筑业销售价格指数', 'pmi020401'],
  ['服务业销售价格指数', 'pmi020402'],
  ['非制造业从业人员指数', 'pmi020500'],
  ['建筑业从业人员指数', 'pmi020501'],
  ['服务业从业人员指数', 'pmi020502'],
  ['非制造业业务活动预期指数', 'pmi020600'],
  ['建筑业业务活动预期指数', 'pmi020601'],
  ['服务业业务活动预期指数', 'pmi020602'],
  ['非制造业新出口订单指数', 'pmi020700'],
  ['非制造业在手订单指数', 'pmi020800'],
  ['非制造业存货指数', 'pmi020900'],
  ['非制造业供应商配送时间指数', 'pmi021000'],
  ['综合PMI产出指数', 'pmi030000'],
];

const INDICATORS: Readonly<Record<(typeof MACRO_INDICATORS)[number], Indicator>> = {
  shibor: rates('Shibor利率数据', 'shibor', QUOTE_TENORS),
  lpr: rates('LPR贷款市场报价利率', 'shibor_lpr', ['1y', '5y']),
  hibor: rates('Hibor利率数据', 'hibor', ['on', '1w', '2w', '1m', '2m', '3m', '6m', '12m']),
  libor: rates('Libor利率数据', 'libor', LIBOR_TENORS, {
    fields: ['date', 'curr_type', ...LIBOR_TENORS],
    params: { curr_type: 'USD' },
    ended: '20240930', // https://www.fca.org.uk/news/press-releases/end-libor
    note: 'LIBOR 已于 2024-09-30 全部停止发布，之后没有数据。',
  }),
  shibor_quote: {
    title: 'Shibor银行报价数据', api: 'shibor_quote', period: 'day',
    fields: ['date', 'bank', ...QUOTE_TENORS.flatMap(tenor => [`${tenor}_b`, `${tenor}_a`])],
    render: blocks(row => {
      const quotes = QUOTE_TENORS.map(tenor => `${TENORS[tenor]}: 买价${percent(row[`${tenor}_b`])} 卖价${percent(row[`${tenor}_a`])}`);
      const lines = quotes.flatMap((quote, index) => (index % 2 ? [] : [[quote, quotes[index + 1]].join('  ')]));
      return ` ${formatDate(row.date)} - ${shown(row.bank)}\n${lines.join('\n')}\n`;
    }),
  },
  gdp: {
    title: '国内生产总值(GDP)', api: 'cn_gdp', period: 'quarter',
    fields: ['quarter', 'gdp', 'gdp_yoy', 'pi', 'pi_yoy', 'si', 'si_yoy', 'ti', 'ti_yoy'],
    // The documentation calls gdp_yoy 当季同比, but its sample holds the published year-to-date rates (2019Q3: 6.2, third quarter alone: 6.0).
    note: '以下金额和增速都是年初至该季度末的累计值，不是单个季度的数值。单季金额 = 本季累计 − 上季累计。',
    render: blocks(row => ` ${shown(row.quarter)}（年初至本季度累计）\n${
      ([['GDP', 'gdp'], ['第一产业', 'pi'], ['第二产业', 'si'], ['第三产业', 'ti']] as const)
        .map(([name, field]) => `${name}累计: ${shown(row[field], '亿元')}  累计同比: ${percent(row[`${field}_yoy`])}\n`).join('')
    }`),
  },
  cpi: {
    title: '居民消费价格指数(CPI)', api: 'cn_cpi', period: 'month',
    fields: ['month', ...['nt', 'town', 'cnt'].flatMap(area => ['val', 'yoy', 'mom', 'accu'].map(kind => `${area}_${kind}`))],
    render: blocks(row => ` ${formatMonth(row.month)}\n${
      ([['全国CPI', 'nt'], ['城市CPI', 'town'], ['农村CPI', 'cnt']] as const)
        .map(([name, area]) => `${name}: ${shown(row[`${area}_val`])}  同比: ${percent(row[`${area}_yoy`])}  环比: ${percent(row[`${area}_mom`])}  累计(上年同期=100): ${shown(row[`${area}_accu`])}\n`).join('')
    }`),
  },
  ppi: {
    title: '工业生产者出厂价格指数(PPI)', api: 'cn_ppi', period: 'month',
    fields: ['month', ...['yoy', 'mom', 'accu'].flatMap(kind => PPI_GROUPS.flatMap(([, items]) => items.map(([, prefix]) => `${prefix}_${kind}`)))],
    render: blocks(row => ` ${formatMonth(row.month)}\n\n${
      PPI_GROUPS.map(([heading, items]) => `${heading}\n${items
        .map(([label, prefix]) => `${label}同比: ${percent(row[`${prefix}_yoy`])}  环比: ${percent(row[`${prefix}_mom`])}  累计同比: ${percent(row[`${prefix}_accu`])}\n`).join('')}`).join('\n')
    }`),
  },
  cn_m: {
    title: '货币供应量', api: 'cn_m', period: 'month',
    fields: ['month', ...['m0', 'm1', 'm2'].flatMap(name => [name, `${name}_yoy`, `${name}_mom`])],
    render: blocks(row => ` ${formatMonth(row.month)}\n${
      ['m0', 'm1', 'm2'].map(name => `${name.toUpperCase()}: ${shown(row[name], '亿元')}  同比: ${percent(row[`${name}_yoy`])}  环比: ${percent(row[`${name}_mom`])}\n`).join('')
    }`),
  },
  cn_pmi: {
    title: '采购经理指数(PMI)', api: 'cn_pmi', period: 'month',
    fields: ['month', ...PMI_FIELDS.map(([, field]) => field)],
    render: rows => [
      ' 采购经理指数(PMI)数据\n',
      `| 月份 | ${PMI_FIELDS.map(([name]) => name).join(' | ')} |`,
      `|${'---|'.repeat(PMI_FIELDS.length + 1)}`,
      ...rows.map(row => `| ${formatMonth(row.month)} | ${PMI_FIELDS.map(([, field]) => (shown(row[field]) === 'N/A' ? '-' : row[field])).join(' | ')} |`),
      '\n数据说明：PMI指数50为荣枯分界线，高于50表示扩张，低于50表示收缩。',
    ].join('\n'),
  },
  cn_sf: {
    // The documentation has only sf_month; earlier releases used cn_sf.
    title: '社会融资规模', api: 'sf_month', alias: 'cn_sf', period: 'month',
    fields: ['month', 'inc_month', 'inc_cumval', 'stk_endval'],
    render: blocks(row => (
      ` ${formatMonth(row.month)}\n当月增量: ${shown(row.inc_month, '亿元')}  累计增量: ${shown(row.inc_cumval, '亿元')}\n存量期末值: ${shown(row.stk_endval, '万亿元')}\n`
    )),
  },
};

export const macroEcon = {
  async run(args: { indicator: string; start_date?: string; end_date?: string }) {
    try {
      const name = normalizeEnumInput(args.indicator, MACRO_INDICATORS, 'indicator');
      const indicator = INDICATORS[name];
      const { length, params: [start, end], encode, field } = PERIODS[indicator.period];
      const range = dateWindow(
        { start_date: normalizeOptionalDate(args.start_date, 'start_date'), end_date: normalizeOptionalDate(args.end_date, 'end_date') },
        length,
        indicator.ended ?? shanghaiToday(),
      );

      if (indicator.ended && range.start_date > indicator.ended) {
        return recordResult(` ${indicator.title}\n\n暂无数据：${indicator.note}`, false);
      }

      const result = await fetchIndicator(indicator, {
        ...indicator.params, [start]: encode(range.start_date), [end]: encode(range.end_date),
      });
      // Other sources may cover the period, so an empty answer goes on to them.
      if (!result.data.length) throw new ProviderError('empty', `没有${name}在该时间段的数据`);

      const heading = ` ${indicator.title}\n\n查询时间范围: ${range.start_date} - ${range.end_date}\n数据条数: ${result.data.length}条记录\n\n`;
      const note = indicator.note ? `> 说明：${indicator.note}\n\n` : '';
      return { content: [{ type: 'text', text: `${heading}${note}${incompleteNotice(result, field)}---\n\n${indicator.render(result.data)}` }] };
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      console.error('获取宏观经济数据失败:', error);
      const message = error instanceof InvalidToolInputError
        ? '输入参数无效，请选择受支持的宏观经济指标，日期使用 YYYYMMDD。'
        : '暂时无法获取宏观经济数据，请稍后重试并检查参数。';
      const supported = MACRO_INDICATORS.map(name => `- ${name}: ${INDICATORS[name].title}`).join('\n');
      return failed(error, { content: [{ type: 'text', text: ` 获取宏观经济数据失败\n\n${message}\n\n支持的指标类型: \n${supported}` }] });
    }
  }
};

/** 40101 covers unknown interface names, but also a bad token, which another name would not cure. */
const isUnknownInterface = (error: unknown) =>
  error instanceof TushareApiError && error.code === 40101 && !/token/i.test(error.message);

async function fetchIndicator({ api, alias, fields }: Indicator, params: Record<string, string>): Promise<TushareResult> {
  try {
    return await callTushare(api, params, fields.join(','));
  } catch (error) {
    if (!alias || !isUnknownInterface(error)) throw error;
    return await callTushare(alias, params, fields.join(','));
  }
}

function formatDate(value: unknown): string {
  const date = shown(value);
  return /^\d{8}$/.test(date) ? `${date.slice(0, 4)}年${date.slice(4, 6)}月${date.slice(6)}日` : date;
}

function formatMonth(value: unknown): string {
  const month = shown(value);
  return /^\d{6}$/.test(month) ? `${month.slice(0, 4)}年${month.slice(4)}月` : month;
}
