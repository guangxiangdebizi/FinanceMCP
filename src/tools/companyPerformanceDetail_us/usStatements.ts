import type { TushareRow } from '../../providers/tushare/client.js';
import { BALANCE_SHEET, CASH_FLOW } from '../companyPerformanceDetail/itemLayouts.js';
import { amount, itemStatement, percentOf, UNITED_STATES, type Layout } from '../companyPerformanceDetail/itemStatement.js';

/** 科目按利润表的阅读顺序排列，值是备注。名称取自 NVDA、MSFT 和 JPM 的公开报表，与官方样例（doc_id=394）一致。 */
const INCOME_ITEMS: Readonly<Record<string, string>> = {
  营业收入: '收入',
  主营收入: '收入',
  收入总额: '收入',
  净利息收入: '收入',
  非利息收入合计: '收入',
  营业成本: '成本',
  主营成本: '成本',
  毛利: '利润',
  研发费用: '费用',
  营销费用: '费用',
  一般及行政费用: '费用',
  营业费用: '费用',
  贷款损失准备: '费用',
  非利息支出合计: '费用',
  营业利润: '利润',
  利息收入: '收入',
  利息支出: '费用',
  '其他收入(支出)': '其他',
  持续经营税前利润: '利润',
  所得税: '税收',
  持续经营净利润: '利润',
  净利润: '利润',
  归属于母公司股东净利润: '利润',
  归属于普通股股东净利润: '利润',
  '基本每股收益-普通股': '每股指标',
  '摊薄每股收益-普通股': '每股指标',
  '基本加权平均股数-普通股': '股数',
  '摊薄加权平均股数-普通股': '股数',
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
    const revenue = items.first('营业收入', '收入总额');
    const profit = items.value('净利润');
    const eps = items.first('基本每股收益-普通股', '每股基本收益');
    return [
      [revenue?.name ?? '收入', revenue && amount(revenue.name, revenue.value, market)],
      ['毛利率', percentOf(items.value('毛利'), revenue?.value)],
      ['净利润', profit === undefined ? undefined : amount('净利润', profit, market)],
      ['净利率', percentOf(profit, revenue?.value)],
      ['每股基本收益', eps && amount('每股基本收益', eps.value, market)],
    ];
  },
};

export const formatUsIncomeData = (rows: readonly TushareRow[], code: string) => itemStatement(UNITED_STATES, INCOME, rows, code);
export const formatUsBalanceData = (rows: readonly TushareRow[], code: string) => itemStatement(UNITED_STATES, BALANCE_SHEET, rows, code);
export const formatUsCashflowData = (rows: readonly TushareRow[], code: string) => itemStatement(UNITED_STATES, CASH_FLOW, rows, code);
