import { dragonTigerInst as implementation } from '../providers/tushare/tools/dragonTigerInst.js';

export const dragonTigerInst = {
  name: 'dragon_tiger_inst',
  description: '龙虎榜机构成交明细（top_inst）。必填：交易日期；可选：股票TS代码。返回表格包含买入/卖出/净额及上榜理由等。',
  parameters: {
    type: 'object',
    properties: {
      trade_date: {
        type: 'string',
        description: '交易日期，格式YYYYMMDD'
      },
      ts_code: {
        type: 'string',
        description: '可选，股票TS代码，如 000001.SZ'
      }
    },
    required: ['trade_date']
  },
  run: implementation.run,
};
