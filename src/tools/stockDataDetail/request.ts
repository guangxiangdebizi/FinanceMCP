import {
  InvalidToolInputError,
  STOCK_MARKET_TYPES,
  normalizeEnumInput,
  normalizeFinancialCode,
  normalizeOptionalDate,
  normalizeOptionalEnumInput,
  normalizeOptionalIndicatorList,
} from '../../utils/inputValidation.js';
import { calculateExtendedStartDate, type Timeframe } from './dataCalculator.js';
import { requiredBars } from './indicators.js';
import { splitIndicators } from './paramParser.js';
import { failed } from '../../utils/failure.js';

/** stock_data 的来源无关部分：入参归一化、默认区间、指标所需的扩展区间、失败文案。 */
export type StockDataArgs = {
  code: string;
  market_type: string;
  start_date?: string;
  end_date?: string;
  indicators?: string;
  timeframe?: string;
};

export function toStockDataArgs(args: Readonly<Record<string, any>>): StockDataArgs {
  return {
    code: String(args?.code),
    market_type: String(args?.market_type),
    start_date: args?.start_date ? String(args.start_date) : undefined,
    end_date: args?.end_date ? String(args.end_date) : undefined,
    indicators: args?.indicators ? String(args.indicators) : undefined,
    timeframe: args?.timeframe ? String(args.timeframe) : undefined,
  };
}

export function prepareStockDataRequest(input: StockDataArgs) {
  const marketType = normalizeEnumInput(input.market_type, STOCK_MARKET_TYPES, 'market_type');
  const args: StockDataArgs = {
    ...input,
    code: normalizeFinancialCode(input.code, { allowSlash: marketType === 'crypto' }),
    market_type: marketType,
    start_date: normalizeOptionalDate(input.start_date, 'start_date'),
    end_date: normalizeOptionalDate(input.end_date, 'end_date'),
    indicators: normalizeOptionalIndicatorList(input.indicators),
    timeframe: normalizeOptionalEnumInput(input.timeframe, ['daily', 'weekly', 'monthly'] as const, 'timeframe'),
  };
  console.log(`使用的市场类型: ${marketType}`);

  const requestedIndicators = args.indicators ? splitIndicators(args.indicators) : [];
  console.log('请求的技术指标:', requestedIndicators);

  const compactDate = (date: Date) => date.toISOString().slice(0, 10).replace(/-/g, '');
  const oneMonthAgo = new Date();
  oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
  // 用户请求的时间范围
  const userStartDate = args.start_date || compactDate(oneMonthAgo);
  const userEndDate = args.end_date || compactDate(new Date());

  // 如果有技术指标请求，计算需要的历史数据并扩展获取范围
  let actualStartDate = userStartDate;
  if (requestedIndicators.length > 0) {
    const bars = requiredBars(requestedIndicators);
    // 只有 A 股支持周线和月线，其他市场总是返回日线
    const timeframe = marketType === 'cn' ? (args.timeframe as Timeframe | undefined) : undefined;
    actualStartDate = calculateExtendedStartDate(userStartDate, bars, timeframe);
    console.log(`技术指标需要${bars}根K线预热，扩展开始日期从 ${userStartDate} 到 ${actualStartDate}`);
  }

  return { args, marketType, requestedIndicators, userStartDate, userEndDate, actualStartDate, actualEndDate: userEndDate };
}

export function stockDataFailure(error: unknown) {
  const message = error instanceof InvalidToolInputError
    ? '输入参数无效，请按支持格式提交股票代码和市场类型。'
    : '暂时无法获取数据，请稍后重试并检查参数。';
  
  return failed(error, {
    content: [
      {
        type: "text",
        text: `# 获取股票数据失败\n\n${message}\n\n请检查股票代码和市场类型是否正确：\n- A股格式："000001.SZ"\n- 美股格式："AAPL"\n- 港股格式："00700.HK"\n- 外汇格式："USDCNH.FXCM"（美元人民币）\n- 期货格式："CU2501.SHF"\n- 基金格式："159919.SZ"\n- 债券逆回购格式："204001.SH"\n- 可转债格式："113008.SH"\n- 期权格式："10001313.SH"\n\n技术指标使用说明（必须明确指定参数）：\n- **MACD**: macd(快线,慢线,信号线) - 例：macd(12,26,9)\n- **RSI**: rsi(周期) - 例：rsi(14)\n- **KDJ**: kdj(K周期,K平滑,D平滑) - 例：kdj(9,3,3)\n- **布林带**: boll(周期,标准差倍数) - 例：boll(20,2)\n- **移动平均线**: ma(周期) - 例：ma(5)、ma(10)、ma(20)\n\n使用示例：\n- "macd(12,26,9) rsi(14)"\n- "kdj(9,3,3) boll(20,2) ma(30)"\n- "macd(5,10,5) ma(5) ma(10)"`
      }
    ]
  });
}
