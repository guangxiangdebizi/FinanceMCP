import { csiIndexConstituents as implementation } from '../providers/tushare/tools/csiIndexConstituents.js';

export { parseCashDividendPerShare } from '../providers/tushare/tools/csiIndexConstituents.js';

export const csiIndexConstituents = {
  name: 'csi_index_constituents',
  description: '获取中证指数公司(CSI)指数（含行业/主题）的区间行情、成分权重与估值/财务摘要（PE TTM、PB、股息率、ROE、ROA、净利率、每股经营现金流、资产负债率、营收同比、资产周转率、毛利率、三费比率、现金分红率）。财务指标取截止日前已公布的最近一期，并列出报告期、权重日期和估值日期。',
  parameters: {
    type: 'object',
    properties: {
      index_code: {
        type: 'string',
        description: "指数代码(仅限CSI，含行业/主题)。请使用 .SH/.SZ 形式且能在 Tushare index_weight 查询到权重的代码，例如中证证券公司 '399975.SZ'；也支持宽基 '000300.SH'、'000905.SH'，以及 'sh000300'、'sz399006' 形式"
      },
      start_date: {
        type: 'string',
        description: '开始日期，YYYYMMDD 或 YYYY-MM-DD'
      },
      end_date: {
        type: 'string',
        description: '结束日期，YYYYMMDD 或 YYYY-MM-DD'
      }
    },
    required: ['index_code', 'start_date', 'end_date']
  },
  run: implementation.run,
};
