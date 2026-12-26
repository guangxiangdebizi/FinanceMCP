import type { TushareRow } from '../../providers/tushare/client.js';
import { column, day, fixed, isMissing, record, short, table } from '../../providers/tushare/display.js';
import { MISSING, shown } from '../../providers/tushare/figures.js';
import { comparison, periodOf, UNITED_STATES } from '../companyPerformanceDetail/itemStatement.js';
import { parseNumber } from '../../utils/units.js';

type Show = (value: unknown) => string;

/** 金额按接口给的币种，不加 $：以其他货币记账的公司也在内。 */
const money: Show = value => short(value, '元', UNITED_STATES.money);
const perShare: Show = value => fixed(value, 4);
const inUnit = (unit: string): Show => value => fixed(value, 2, unit);
const [percent, times, turns, days] = ['%', '倍', '次', '天'].map(inUnit);
const plain: Show = value => fixed(value, 4);

interface Indicator {
  readonly name: string;
  /** 一般企业、银行和保险公司用不同的字段名，取第一个有值的；同比是同名加 _yoy。 */
  readonly fields: readonly string[];
  readonly show: Show;
}

/**
 * 官方字段全部列出（doc_id=393）。文档没有写单位的字段用公开数据按定义验算过：
 * 产权比率 = 负债率 ÷ (1 − 负债率)，贷款回报率 = 总资产净利率 ÷ (贷款/总资产)，都是百分数；
 * 贷款/存款等比值是小数。
 */
const SECTIONS: Readonly<Record<string, readonly Indicator[]>> = {
  '💰 核心财务指标': [
    { name: '营业收入', fields: ['operate_income', 'total_income'], show: money },
    { name: '毛利', fields: ['gross_profit'], show: money },
    { name: '净利息收入', fields: ['net_interest_income'], show: money },
    { name: '保费收入', fields: ['premium_income'], show: money },
    { name: '贷款损失准备', fields: ['loan_loss_provision'], show: money },
    { name: '归母净利润', fields: ['parent_holder_netprofit'], show: money },
  ],
  '📈 盈利能力指标': [
    { name: '毛利率', fields: ['gross_profit_ratio'], show: percent },
    { name: '净利率', fields: ['net_profit_ratio'], show: percent },
    { name: '净资产收益率(ROE)', fields: ['roe_avg', 'roe'], show: percent },
    { name: '总资产收益率(ROA)', fields: ['roa'], show: percent },
    { name: '贷款回报率', fields: ['rol'], show: percent },
    { name: '存款回报率', fields: ['rod'], show: percent },
  ],
  '🏛️ 偿债能力指标': [
    { name: '资产负债率', fields: ['debt_asset_ratio', 'debt_ratio'], show: percent },
    { name: '产权比率', fields: ['equity_ratio'], show: percent },
    { name: '流动比率', fields: ['current_ratio'], show: times },
    { name: '速动比率', fields: ['speed_ratio'], show: times },
    { name: '经营业务现金净额/流动负债', fields: ['ocf_liqdebt'], show: times },
    { name: '贷款/股东权益', fields: ['loan_equity'], show: times },
    { name: '存款/股东权益', fields: ['deposit_equity'], show: times },
    { name: '贷款/存款', fields: ['loan_deposit'], show: plain },
    { name: '贷款/总资产', fields: ['loan_assets'], show: plain },
    { name: '存款/总资产', fields: ['deposit_assets'], show: plain },
  ],
  '⚡ 运营效率指标': [
    { name: '存货周转率', fields: ['inventory_tr'], show: turns },
    { name: '应收账款周转率', fields: ['accounts_rece_tr'], show: turns },
    { name: '总资产周转率', fields: ['total_assets_tr', 'capitial_ratio'], show: turns },
    { name: '存货周转天数', fields: ['inventory_tdays'], show: days },
    { name: '应收账款周转天数', fields: ['accounts_rece_tdays'], show: days },
    { name: '总资产周转天数', fields: ['total_assets_tdays'], show: days },
    { name: '保费收入/赔付支出', fields: ['payout_ratio'], show: times },
  ],
  '📊 每股指标': [
    { name: '每股基本收益', fields: ['basic_eps', 'basic_eps_cs'], show: perShare },
    { name: '每股稀释收益', fields: ['diluted_eps', 'diluted_eps_cs'], show: perShare },
  ],
};

/** 多期对比只列能看出经营变化的几项。 */
const COMPARED = ['营业收入', '归母净利润', '每股基本收益', '净资产收益率(ROE)', '总资产收益率(ROA)'];
const ALL = Object.values(SECTIONS).flat();

const fieldOf = (row: TushareRow, { fields }: Indicator) => fields.find(field => !isMissing(row[field]));
const growthOf = (row: TushareRow, { fields }: Indicator) => fields.map(field => row[`${field}_yoy`]).find(value => !isMissing(value));

const FACTS = [
  column('会计准则', 'accounting_standards'),
  column('币种', 'currency'),
  column('报告期开始', 'start_date', day),
  column('公告日期', 'notice_date', day),
  column('年结日(月-日)', 'financial_date'),
];

function sections(row: TushareRow): string {
  return Object.entries(SECTIONS).map(([heading, indicators]) => {
    const lines = indicators
      .map(indicator => ({ indicator, field: fieldOf(row, indicator), growth: growthOf(row, indicator) }))
      .filter(({ field, growth }) => field !== undefined || growth !== undefined)
      .map(({ indicator, field, growth }) => ({
        name: indicator.name,
        value: field === undefined ? MISSING : indicator.show(row[field]),
        growth: percent(growth),
      }));
    if (!lines.length) return '';
    return `### ${heading}\n\n${table([
      column('指标', 'name', name => `**${name}**`), column('数值', 'value'), column('同比变化', 'growth'),
    ], lines)}\n`;
  }).join('');
}

const distinct = (rows: readonly TushareRow[], field: string) =>
  [...new Set(rows.map(row => row[field]).filter(value => !isMissing(value)))].join('、') || '接口未提供';

export function formatUsIndicatorData(rows: readonly TushareRow[], code: string) {
  const reports = [...rows].sort((a, b) => String(a.end_date).localeCompare(String(b.end_date)));
  const periods = reports.map(row => periodOf(row, [row.date_type, row.report_type].filter(Boolean).join(' ')));
  let text = `# ${rows[0].security_name_abbr || code} (${code}) 美股财务指标数据\n\n`;
  reports.forEach((row, index) => {
    text += `## 📊 ${periods[index].title}\n\n${record(FACTS, row)}\n${sections(row)}---\n\n`;
  });
  if (reports.length > 1) {
    text += comparison('财务指标', periods, ALL.filter(({ name }) => COMPARED.includes(name)).map(indicator => ({
      name: indicator.name,
      values: reports.map(row => parseNumber(row[fieldOf(row, indicator) ?? ''])),
      show: indicator.show,
    })));
  }
  text += '## 📋 数据说明\n\n- **数据来源**: Tushare美股财务数据\n'
    + `- **货币单位**: ${distinct(rows, 'currency')}（所有金额均为该币种）\n`
    + `- **会计准则**: ${distinct(rows, 'accounting_standards')}\n- **数据条数**: ${rows.length} 条财务指标数据\n`;
  return { content: [{ type: 'text', text }] };
}
