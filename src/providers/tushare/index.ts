import { toStockDataMinutesArgs } from '../../tools/stockDataDetail/minutesRequest.js';
import { toStockDataArgs } from '../../tools/stockDataDetail/request.js';
import { BUILTIN_FAILURE_REASONS, runBuiltinTool, type ToolRunner } from '../builtin.js';
import { tushareBars } from './barSource.js';
import { TUSHARE_CREDENTIAL, withTushareToken } from './config.js';
import { MARKETS } from './quotes.js';
import { blockTrade } from './tools/blockTrade.js';
import { companyPerformance, STATEMENT_TYPES } from './tools/companyPerformance.js';
import { companyPerformance_hk } from './tools/companyPerformance_hk.js';
import { companyPerformance_us } from './tools/companyPerformance_us.js';
import { convertibleBond } from './tools/convertibleBond.js';
import { csiIndexConstituents } from './tools/csiIndexConstituents.js';
import { dragonTigerInst } from './tools/dragonTigerInst.js';
import { fundData } from './tools/fundData.js';
import { runFundManagerByName } from './tools/fundManagerByName.js';
import { futuresData } from './tools/futuresData.js';
import { hotNews } from './tools/hotNews.js';
import { INDEX_HISTORY_TYPES, indexData } from './tools/indexData.js';
import { macroEcon } from './tools/macroEcon.js';
import { marginTrade } from './tools/marginTrade.js';
import { moneyFlow } from './tools/moneyFlow.js';
import { stockData } from './tools/stockData.js';
import { stockDataMinutes } from './tools/stockDataMinutes.js';

import { INDEX_DATA_TYPES, STOCK_MARKET_TYPES } from '../../utils/inputValidation.js';
import { declareCapabilities, type Capability, type SourceProvider } from '../extension.js';

const capabilities: Capability[] = [
  { tool: 'company_performance', when: {} },
  { tool: 'company_performance', when: { data_type: STATEMENT_TYPES }, asOf: true },
  { tool: 'stock_data', when: { market_type: STOCK_MARKET_TYPES.filter(market => MARKETS[market]?.factor) } },
  { tool: 'stock_data', when: { market_type: STOCK_MARKET_TYPES.filter(market => MARKETS[market] && !MARKETS[market].factor), adjust: ['none', undefined] } },
  { tool: 'stock_data_minutes', when: { market_type: ['cn'] } },
  { tool: 'index_data', when: { data_type: [...INDEX_HISTORY_TYPES, undefined] } },
  { tool: 'index_data', when: { data_type: INDEX_DATA_TYPES.filter(type => !INDEX_HISTORY_TYPES.includes(type)), indicators: [undefined] } },
];

const RUNNERS: Readonly<Record<string, ToolRunner>> = {
  stock_data: args => stockData.run(toStockDataArgs(args)),
  stock_data_minutes: args => stockDataMinutes.run(toStockDataMinutesArgs(args)),
  index_data: args => indexData.run({
    code: String(args.code),
    start_date: args.start_date ? String(args.start_date) : undefined,
    end_date: args.end_date ? String(args.end_date) : undefined,
    data_type: args.data_type ? String(args.data_type) : undefined,
    indicators: args.indicators ? String(args.indicators) : undefined,
  }),
  macro_econ: args => macroEcon.run({
    indicator: String(args.indicator),
    start_date: args.start_date ? String(args.start_date) : undefined,
    end_date: args.end_date ? String(args.end_date) : undefined,
  }),
  company_performance: args => companyPerformance.run({
    as_of: args.as_of,
    ts_code: args.ts_code ? String(args.ts_code) : undefined,
    data_type: String(args.data_type),
    start_date: args.start_date ? String(args.start_date) : undefined,
    end_date: args.end_date ? String(args.end_date) : undefined,
    period: args.period ? String(args.period) : undefined,
  }),
  fund_data: args => fundData.run({
    ts_code: args.ts_code ? String(args.ts_code) : undefined,
    data_type: String(args.data_type),
    start_date: args.start_date ? String(args.start_date) : undefined,
    end_date: args.end_date ? String(args.end_date) : undefined,
    period: args.period ? String(args.period) : undefined,
    trade_date: args.trade_date ? String(args.trade_date) : undefined,
    name: args.name ? String(args.name) : undefined,
    year: args.year ? String(args.year) : undefined,
    quarter: args.quarter ? String(args.quarter) : undefined,
  }),
  fund_manager_by_name: args => runFundManagerByName({
    name: String(args.name),
    ann_date: args.ann_date ? String(args.ann_date) : undefined,
  }),
  convertible_bond: args => convertibleBond.run({
    ts_code: args.ts_code ? String(args.ts_code) : undefined,
    data_type: String(args.data_type),
    start_date: args.start_date ? String(args.start_date) : undefined,
    end_date: args.end_date ? String(args.end_date) : undefined,
    period: args.period ? String(args.period) : undefined,
  }),
  block_trade: args => blockTrade.run({
    code: args.code ? String(args.code) : undefined,
    start_date: args.start_date ? String(args.start_date) : undefined,
    end_date: args.end_date ? String(args.end_date) : undefined,
  }),
  money_flow: args => moneyFlow.run({
    query_type: args.query_type ? String(args.query_type) : undefined,
    ts_code: args.ts_code ? String(args.ts_code) : undefined,
    start_date: args.start_date ? String(args.start_date) : undefined,
    end_date: args.end_date ? String(args.end_date) : undefined,
    content_type: args.content_type ? String(args.content_type) : undefined,
    trade_date: args.trade_date ? String(args.trade_date) : undefined,
  }),
  margin_trade: args => marginTrade.run({
    data_type: String(args.data_type),
    ts_code: args.ts_code ? String(args.ts_code) : undefined,
    start_date: args.start_date ? String(args.start_date) : undefined,
    end_date: args.end_date ? String(args.end_date) : undefined,
    exchange: args.exchange ? String(args.exchange) : undefined,
  }),
  company_performance_hk: args => companyPerformance_hk.run({
    ts_code: String(args.ts_code),
    data_type: String(args.data_type),
    start_date: String(args.start_date),
    end_date: String(args.end_date),
    period: args.period ? String(args.period) : undefined,
    ind_name: args.ind_name ? String(args.ind_name) : undefined,
  }),
  company_performance_us: args => companyPerformance_us.run({
    ts_code: String(args.ts_code),
    data_type: String(args.data_type),
    start_date: String(args.start_date),
    end_date: String(args.end_date),
    period: args.period ? String(args.period) : undefined,
  }),
  csi_index_constituents: args => csiIndexConstituents.run({
    index_code: args.index_code ? String(args.index_code) : undefined,
    start_date: args.start_date ? String(args.start_date) : undefined,
    end_date: args.end_date ? String(args.end_date) : undefined,
  }),
  dragon_tiger_inst: args => dragonTigerInst.run({
    trade_date: args.trade_date ? String(args.trade_date) : undefined,
    ts_code: args.ts_code ? String(args.ts_code) : undefined,
  }),
  hot_news_7x24: args => hotNews.run({ limit: args.limit }),
  futures_data: args => futuresData.run({
    trade_date: args.trade_date ? String(args.trade_date) : undefined,
    symbol: args.symbol ? String(args.symbol) : undefined,
    broker: args.broker ? String(args.broker) : undefined,
  }),
};

export const tushareProvider: SourceProvider = {
  id: 'tushare',
  label: 'Tushare',
  defaultPriority: 10,
  credentials: [TUSHARE_CREDENTIAL],
  credentialAliases: {
    [TUSHARE_CREDENTIAL.field]: {
      headers: ['x-api-key'],
      bearer: true,
      query: ['tushare_token', 'TUSHARE_TOKEN'],
    },
  },
  failureReasons: BUILTIN_FAILURE_REASONS,
  builtin: true,
  ...declareCapabilities(capabilities, Object.keys(RUNNERS)),
  execute: (request, ctx) => withTushareToken(ctx, () => runBuiltinTool(RUNNERS, request)),
  quotes: tushareBars,
};
