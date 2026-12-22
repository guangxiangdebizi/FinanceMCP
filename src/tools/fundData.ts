import { fundData as implementation } from '../providers/tushare/tools/fundData.js';

export const fundData = {
  name: "fund_data",
  description: "获取公募基金和ETF相关数据，包括基金列表、基金经理、基金净值、基金分红、基金持仓、基金公司、ETF复权因子、销售保有规模和场内基金专业因子等数据。",
  parameters: {
    type: "object",
    properties: {
      ts_code: {
        type: "string",
        description: "基金代码，如'150018.SZ'表示银华深证100分级，'001753.OF'表示场外基金。注意：查询基金列表(basic)时必须提供此参数"
      },
      data_type: {
        type: "string",
        description: "数据类型，可选值：basic(基金列表)、manager(基金经理)、nav(基金净值)、dividend(基金分红)、portfolio(基金持仓)、company(基金管理人列表)、adjustment(ETF/基金复权因子)、sales_volume(销售机构公募基金保有规模)、factor(场内基金专业技术因子)、all(基础组合数据)",
        enum: ["basic", "manager", "nav", "dividend", "portfolio", "company", "adjustment", "sales_volume", "factor", "all"]
      },

      start_date: {
        type: "string",
        description: "起始日期，格式为YYYYMMDD，如'20230101'。重要：对于基金持仓(portfolio)数据和基金净值(nav)数据，如果不指定时间参数，将返回所有历史数据，可能数据量很大。建议指定时间范围或使用period参数"
      },
      end_date: {
        type: "string",
        description: "结束日期，格式为YYYYMMDD，如'20231231'。配合start_date使用可限制数据范围"
      },
      period: {
        type: "string",
        description: "特定报告期，格式为YYYYMMDD。例如：'20231231'表示2023年年报，'20240630'表示2024年中报，'20220630'表示2022年三季报，'20240331'表示2024年一季报。指定此参数时将忽略start_date和end_date"
      },
      trade_date: {
        type: "string",
        description: "交易日期，格式为YYYYMMDD。用于 adjustment/factor 等按交易日查询的分支"
      },
      name: {
        type: "string",
        description: "机构名称。用于 sales_volume 查询销售机构保有规模"
      },
      year: {
        type: "string",
        description: "年度。用于 sales_volume，例如'2024'"
      },
      quarter: {
        type: "string",
        description: "季度。用于 sales_volume，例如'1'、'2'、'3'、'4'"
      }
    },
    required: ["data_type"]
  },
  run: implementation.run,
};
