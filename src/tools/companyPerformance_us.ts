import { companyPerformance_us as implementation } from '../providers/tushare/tools/companyPerformance_us.js';

export const companyPerformance_us = {
  name: "company_performance_us",
  description: "获取美股上市公司综合表现数据，包括利润表、资产负债表、现金流量表和财务指标数据",
  parameters: {
    type: "object",
    properties: {
      ts_code: {
        type: "string",
        description: "美股代码，如'NVDA'表示英伟达，'AAPL'表示苹果，'TSLA'表示特斯拉"
      },
      data_type: {
        type: "string",
        description: "数据类型：income(利润表)、balance(资产负债表)、cashflow(现金流量表)、indicator(财务指标)",
        enum: ["income", "balance", "cashflow", "indicator"]
      },
      start_date: {
        type: "string",
        description: "报告期起始日期，格式为YYYYMMDD，如'20230101'"
      },
      end_date: {
        type: "string",
        description: "报告期结束日期，格式为YYYYMMDD，如'20231231'"
      },
      period: {
        type: "string",
        description: "特定报告期，填季度最后一天，格式为YYYYMMDD，如'20241231'。财年与自然年不同的公司按最接近的季度末填写，如英伟达截至2025-01-26的年报填'20241231'。指定此参数时将忽略start_date和end_date"
      }
    },
    required: ["ts_code", "data_type", "start_date", "end_date"]
  },
  run: implementation.run,
};
