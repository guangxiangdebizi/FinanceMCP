import { stockData as implementation } from '../providers/tushare/tools/stockData.js';
import { STOCK_MARKET_TYPES } from '../utils/inputValidation.js';

export const stockData = {
  name: "stock_data",
  description: "获取指定股票/加密资产的历史行情数据，支持A股、美股、港股、外汇、期货、基金、债券逆回购、可转债、期权、加密货币(通过Binance)",
  parameters: {
    type: "object",
    properties: {
      code: {
        type: "string",
        maxLength: 40,
        pattern: "^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$",
        description: "股票/合约/加密资产代码。股票示例：'000001.SZ'(A股平安银行)、'AAPL'(美股)、'00700.HK'(港股)、'USDCNH.FXCM'(外汇)、'CU2501.SHF'(期货)、'159919.SZ'(基金)、'204001.SH'(逆回购)、'113008.SH'(可转债)、'10001313.SH'(期权)。加密示例(需 market_type=crypto，Binance)：推荐标准写法 'BTCUSDT'、'ETHUSDT'、'USDCUSDT'、'FDUSDUSDT' 等；也兼容 'BTC-USDT' 或 'BTC/USDT'。常见报价币：USDT、USDC、FDUSD、TUSD、BUSD、BTC、ETH。注意：若写 'USD' 会自动映射为 'USDT'（如 'BTC-USD' → 'BTCUSDT'）。"
      },
      market_type: {
        type: "string",
        enum: [...STOCK_MARKET_TYPES],
        description: "市场类型（必需），可选值：cn(A股),us(美股),hk(港股),fx(外汇),futures(期货),fund(基金),repo(债券逆回购),convertible_bond(可转债),options(期权),crypto(加密货币/Binance)"
      },
      start_date: {
        type: "string",
        description: "起始日期，格式为YYYYMMDD，如'20230101'"
      },
      end_date: {
        type: "string",
        description: "结束日期，格式为YYYYMMDD，如'20230131'"
      },
      indicators: {
        type: "string",
        description: "需要计算的技术指标，多个指标用空格分隔。支持的指标：macd(MACD指标)、rsi(相对强弱指标)、kdj(随机指标)、boll(布林带)、ma(均线指标)。必须明确指定参数，例如：'macd(12,26,9) rsi(14) kdj(9,3,3) boll(20,2) ma(10)'"
      },
      timeframe: {
        type: "string",
        enum: ["daily", "weekly", "monthly"],
        description: "K线周期，可选值：daily(日线，默认)、weekly(周线)、monthly(月线)。weekly/monthly 仅支持 cn(A股) 市场，其他市场忽略此参数。"
      }
    },
    required: ["code", "market_type"]
  },
  run: implementation.run,
};
