import { toStockDataMinutesArgs } from '../../tools/stockDataDetail/minutesRequest.js';
import { toStockDataArgs } from '../../tools/stockDataDetail/request.js';
import { BUILTIN_FAILURE_REASONS, runBuiltinTool, type ToolRunner } from '../builtin.js';
import type { SourceProvider } from '../extension.js';
import { binanceCatalog } from './catalog.js';
import { runCryptoDaily } from './daily.js';
import { runCryptoMinutes } from './minutes.js';

const RUNNERS: Readonly<Record<string, ToolRunner>> = {
  stock_data: args => runCryptoDaily(toStockDataArgs(args)),
  stock_data_minutes: args => runCryptoMinutes(toStockDataMinutesArgs(args)),
};

export const binanceProvider: SourceProvider = {
  id: 'binance',
  label: 'Binance',
  defaultPriority: 40,
  credentials: [],
  failureReasons: BUILTIN_FAILURE_REASONS,
  builtin: true,
  tools: Object.keys(RUNNERS),
  supports: ({ args }) => String(args.market_type ?? '').trim().toLowerCase() === 'crypto',
  execute: request => runBuiltinTool(RUNNERS, request),
  catalog: binanceCatalog,
};
