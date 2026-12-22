import { blockTrade as implementation } from '../providers/tushare/tools/blockTrade.js';

export const blockTrade = {
  name: "block_trade",
  description: "获取大宗交易数据，包括成交价格、成交量、买卖双方营业部等详细信息",
  parameters: {
    type: "object",
    properties: {
      code: {
        type: "string",
        description: "股票代码（可选），如'000001.SZ'表示平安银行。不填写则查询全市场大宗交易"
      },
      start_date: {
        type: "string",
        description: "起始日期，格式为YYYYMMDD，如'20230101'"
      },
      end_date: {
        type: "string",
        description: "结束日期，格式为YYYYMMDD，如'20231231'"
      }
    },
    required: ["start_date", "end_date"]
  },
  run: implementation.run,
};
