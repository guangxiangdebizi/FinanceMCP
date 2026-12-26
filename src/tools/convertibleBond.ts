import { convertibleBond as implementation } from '../providers/tushare/tools/convertibleBond.js';

export const convertibleBond = {
  name: "convertible_bond",
  description: "获取可转债非行情与生命周期数据，支持发行、强赎、转股、票面利率、评级和十大持有人查询",
  parameters: {
    type: "object",
    properties: {
      ts_code: {
        type: "string",
        description: "可转债代码，如'110018.SH'表示国电转债，'113005.SH'表示平安转债。issue 和 info 可以不填，其他类型必填"
      },
      data_type: {
        type: "string",
        description: "数据类型：issue(可转债发行数据)、info(可转债详细信息，通过代码查询，已废弃，建议改用显式分支)、call(强赎数据，需ts_code)、conversion(转股数据，需ts_code)、rate(票面利率，需ts_code)、rating(评级历史，需ts_code)、holders(十大持有人，需ts_code)",
        enum: ["issue", "info", "call", "conversion", "rate", "rating", "holders"]
      },
      start_date: {
        type: "string",
        description: "起始日期，格式为YYYYMMDD，如'20230101'。用于查询发行数据的公告日期范围；不填代码也不填日期时，查询去年和今年公告的可转债"
      },
      end_date: {
        type: "string",
        description: "结束日期，格式为YYYYMMDD，如'20230131'。用于查询发行数据的公告日期范围"
      },
      period: {
        type: "string",
        description: "报告期，格式为YYYYMMDD。用于 holders 分支，例如'20240630'"
      }
    },
    required: ["data_type"]
  },
  run: implementation.run,
};
