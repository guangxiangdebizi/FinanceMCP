import { toStockDataMinutesArgs } from '../../tools/stockDataDetail/minutesRequest.js';
import { toStockDataArgs } from '../../tools/stockDataDetail/request.js';
import { BUILTIN_FAILURE_REASONS, runBuiltinTool, type ToolRunner } from '../builtin.js';
import { binanceCatalog } from './catalog.js';
import { runCryptoDaily } from './daily.js';
import { runCryptoMinutes } from './minutes.js';
import { binanceQuotes } from './quotes.js';

import { matchesCapability, type Capability, type SourceProvider } from '../extension.js';

const capabilities: Capability[] = [
  { tool: 'stock_data', when: { market_type: ['crypto'], adjust: ['none', undefined] } },
  { tool: 'stock_data_minutes', when: { market_type: ['crypto'] } },
];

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
  capabilities,
  supports: request => capabilities.some(row => matchesCapability(row, request)),
  execute: request => runBuiltinTool(RUNNERS, request),
  catalog: binanceCatalog,
  quotes: binanceQuotes,
};
