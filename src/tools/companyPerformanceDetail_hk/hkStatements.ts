import type { TushareRow } from '../../providers/tushare/client.js';
import { BALANCE_SHEET, CASH_FLOW } from '../companyPerformanceDetail/itemLayouts.js';
import { amount, HONG_KONG, itemStatement, percentOf, type Layout } from '../companyPerformanceDetail/itemStatement.js';

/** 科目按利润表的阅读顺序排列，值是备注。名称取自官方样例（doc_id=389）和银行、保险公司的公开报表。 */
const INCOME_ITEMS: Readonly<Record<string, string>> = {
  营运收入: '收入',
  营业额: '收入',
  其他营业收入: '收入',
  经营收入总额: '收入',
  营运支出: '成本',
  经营支出总额: '成本',
  毛利: '盈利',
  其他收益: '收益',
  销售及分销费用: '费用',
  行政开支: '费用',
  研发费用: '费用',
  减值及拨备: '费用',
  经营溢利: '盈利',
  利息收入: '财务',
  利息支出: '财务',
  净利息收入: '财务',
  融资成本: '财务',
  应占联营公司溢利: '投资收益',
  溢利其他项目: '盈利',
  除税前溢利: '盈利',
  税项: '税收',
  持续经营业务税后利润: '盈利',
  除税后溢利: '盈利',
  少数股东损益: '权益',
  股东应占溢利: '盈利',
  每股基本盈利: '每股指标',
  每股摊薄盈利: '每股指标',
  其他全面收益: '综合收益',
  全面收益总额: '综合收益',
};

const INCOME: Layout = {
  title: '利润表',
  sections: [{ remark: '其他' }],
  sectionOf: () => 0,
  remarkOf: item => INCOME_ITEMS[item] ?? '其他',
  order: Object.keys(INCOME_ITEMS),
  compared: true,
  figures(items, market) {
    // 毛利 = 营运收入 − 营运支出，营业额不含其他营业收入；银行和保险公司只有经营收入总额
    const revenue = items.first('营运收入', '营业额', '经营收入总额');
    const profit = items.value('股东应占溢利');
    return [
      [revenue?.name ?? '收入', revenue && amount(revenue.name, revenue.value, market)],
      ['毛利率', percentOf(items.value('毛利'), revenue?.value)],
      ['股东应占溢利', profit === undefined ? undefined : amount('股东应占溢利', profit, market)],
      ['净利率', percentOf(profit, revenue?.value)],
      ['每股基本盈利', items.value('每股基本盈利')?.toFixed(4).concat(` ${market.currency}`)],
    ];
  },
};

export const formatHkIncomeData = (rows: readonly TushareRow[], code: string) => itemStatement(HONG_KONG, INCOME, rows, code);
export const formatHkBalanceData = (rows: readonly TushareRow[], code: string) => itemStatement(HONG_KONG, BALANCE_SHEET, rows, code);
export const formatHkCashflowData = (rows: readonly TushareRow[], code: string) => itemStatement(HONG_KONG, CASH_FLOW, rows, code);
