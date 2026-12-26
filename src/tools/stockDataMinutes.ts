import { INDICATORS_DESCRIPTION } from './stockDataDetail/indicatorsDescription.js';
import { stockDataMinutes as implementation } from '../providers/tushare/tools/stockDataMinutes.js';

export const stockDataMinutes = {
  name: 'stock_data_minutes',
  description: '获取分钟K线数据：A股/加密。支持1MIN/5MIN/15MIN/30MIN/60MIN，时间范围需提供起止日期时间',
  parameters: {
    type: 'object',
    properties: {
      code: {
        type: 'string',
        description: "代码，如 '600519.SH'（A股）或 'BTCUSDT'（加密币对）"
      },
      market_type: {
        type: 'string',
        description: "市场类型：'cn'（A股，Tushare）、'crypto'（加密币对，Binance）"
      },
      start_datetime: {
        type: 'string',
        description: "起始时间，如 '2026-01-05 09:30:00' 或 '20260105093000'。cn 按北京时间，crypto 按 UTC；也可带时区，如 '2026-01-05T09:30:00+08:00'"
      },
      end_datetime: {
        type: 'string',
        description: "结束时间，写法同上；只写日期时取到当天结束"
      },
      freq: {
        type: 'string',
        description: "分钟周期：1MIN/5MIN/15MIN/30MIN/60MIN（不区分大小写）"
      },
      indicators: {
        type: 'string',
        description: INDICATORS_DESCRIPTION
      }
    },
    required: ['code', 'market_type', 'start_datetime', 'end_datetime', 'freq']
  },
  run: implementation.run,
};
