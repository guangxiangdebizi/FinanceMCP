import { fundData as implementation } from '../providers/tushare/tools/fundData.js';

export const fundData = {
  name: "fund_data",
  description: "获取公募基金和ETF相关数据，包括基金列表、基金经理、基金净值、基金分红、基金持仓、基金公司、ETF复权因子、销售保有规模和场内基金专业因子等数据。",
  parameters: {
    type: "object",
    properties: {
      ts_code: {
        type: "string",
        description: "基金代码，如'150018.SZ'表示银华深证100分级，'001753.OF'表示场外基金。basic、dividend和all必须提供；nav和portfolio必须提供此参数或period"
      },
      data_type: {
        type: "string",
        description: "数据类型，可选值：basic(基金列表)、manager(基金经理)、nav(基金净值)、dividend(基金分红)、portfolio(基金持仓)、company(基金管理人列表)、adjustment(ETF/基金复权因子)、sales_volume(销售机构公募基金保有规模)、factor(场内基金专业技术因子)、all(基础组合数据)",
        enum: ["basic", "manager", "nav", "dividend", "portfolio", "company", "adjustment", "sales_volume", "factor", "all"]
      },

      start_date: {
        type: "string",
        description: "起始日期，格式为YYYYMMDD，如'20230101'。nav按净值日期、portfolio按报告期、dividend按公告日期、adjustment和factor按交易日期筛选。不指定时，dividend返回全部历史，其他类型从截止日（默认今天）上一年的1月1日起"
      },
      end_date: {
        type: "string",
        description: "结束日期，格式为YYYYMMDD，如'20231231'。配合start_date使用可限制数据范围"
      },
      period: {
        type: "string",
        description: "特定报告期，格式为YYYYMMDD。例如：'20231231'表示2023年年报，'20240630'表示2024年中报，'20220930'表示2022年三季报，'20240331'表示2024年一季报。指定此参数时将忽略start_date和end_date"
      },
      trade_date: {
        type: "string",
        description: "交易日期，格式为YYYYMMDD。用于 nav、adjustment、factor 查询某一天"
      },
      name: {
        type: "string",
        description: "机构名称。用于 sales_volume 查询销售机构，或 company 按名称查找基金公司"
      },
      year: {
        type: "string",
        description: "年度。用于 sales_volume，例如'2024'"
      },
      quarter: {
        type: "string",
        description: "季度。用于 sales_volume，'1'到'4'"
      }
    },
    required: ["data_type"]
  },
  run: implementation.run,
};
