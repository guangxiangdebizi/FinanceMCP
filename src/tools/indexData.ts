import { INDICATORS_DESCRIPTION } from './stockDataDetail/indicatorsDescription.js';
import { indexData as implementation } from '../providers/tushare/tools/indexData.js';

export const indexData = {
  name: "index_data",
  description: "获取指定股票指数的数据，支持日线/周线/月线行情、国际主要指数、指数基本信息和估值指标",
  parameters: {
    type: "object",
    properties: {
      code: {
        type: "string",
        maxLength: 32,
        pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$",
        description: "指数代码，如'000001.SH'表示上证指数，'399001.SZ'表示深证成指"
      },
      start_date: {
        type: "string",
        description: "起始日期，格式为YYYYMMDD，如'20230101'（basic 以外都有效）"
      },
      end_date: {
        type: "string",
        description: "结束日期，格式为YYYYMMDD，如'20230131'（basic 以外都有效）"
      },
      data_type: {
        type: "string",
        description: "数据类型：daily(日线行情，默认)、weekly(周线行情)、monthly(月线行情)、global(国际主要指数日线)、basic(指数基本信息)、valuation(估值指标-市盈率/市净率/换手率/总市值等，使用index_dailybasic接口)",
        enum: ["daily", "weekly", "monthly", "global", "basic", "valuation"]
      },
      indicators: {
        type: "string",
        description: INDICATORS_DESCRIPTION
      }
    },
    required: ["code"]
  },
  run: implementation.run,
};
