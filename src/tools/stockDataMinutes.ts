import { stockDataMinutes as implementation } from '../providers/tushare/tools/stockDataMinutes.js';

export const stockDataMinutes = {
  name: 'stock_data_minutes',
  description: '获取分钟K线数据：A股/加密。支持1MIN/5MIN/15MIN/30MIN/60MIN，时间范围需提供起止日期时间',
  parameters: {
    type: 'object',
    properties: {
      code: {
        type: 'string',
        description: "股票代码，如 '600519.SH' 或 '000001.SZ'"
      },
      market_type: {
        type: 'string',
        description: "市场类型：'cn'（A股，Tushare）、'crypto'（加密币对，Binance）"
      },
      start_datetime: {
        type: 'string',
        description: "起始日期时间，支持 'YYYYMMDDHHmmss' 或 'YYYY-MM-DD HH:mm:ss'"
      },
      end_datetime: {
        type: 'string',
        description: "结束日期时间，支持 'YYYYMMDDHHmmss' 或 'YYYY-MM-DD HH:mm:ss'"
      },
      freq: {
        type: 'string',
        description: "分钟周期：1MIN/5MIN/15MIN/30MIN/60MIN（不区分大小写）"
      }
    },
    required: ['code', 'market_type', 'start_datetime', 'end_datetime', 'freq']
  },
  run: implementation.run,
};
