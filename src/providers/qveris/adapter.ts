import {
  callQverisCapability,
  createQverisSessionId,
  discoverQverisCapabilities,
  inspectQverisCapabilities,
  probeQverisCapability,
  QverisCapability,
  QverisParameter,
  REQUEST_REJECTED,
} from './client.js';
import { ProviderError } from '../types.js';
import { declareCapabilities } from '../extension.js';
import { isBlank } from '../../utils/jsonSchemaLite.js';

type CanonicalRequest = {
  symbol?: string;
  query?: string;
  indicator?: string;
  startDate?: string;
  endDate?: string;
  reportPeriod?: string;
  interval?: string;
  market?: string;
  limit?: number;
};

type QverisToolPlan = {
  title: string;
  discoveryQuery: string;
  request: CanonicalRequest;
};

export const COMPANY_QUERIES: Record<string, string> = {
  forecast: 'read-only company earnings estimates and forecast API',
  express: 'read-only company earnings results and surprise API',
  indicators: 'read-only company financial ratios and key metrics API',
  dividend: 'read-only company dividend history API',
  mainbz: 'read-only company revenue segment breakdown API',
  holder_number: 'read-only company shareholder count API',
  holder_trade: 'read-only company insider transaction API',
  audit: 'read-only company regulatory filings metadata API',
  company_basic: 'read-only company profile API',
  balance_basic: 'read-only company balance sheet API',
  balance_all: 'read-only company balance sheet API',
  cashflow_basic: 'read-only company cash flow statement API',
  cashflow_all: 'read-only company cash flow statement API',
  income_basic: 'read-only company income statement API',
  income_all: 'read-only company income statement API',
  share_float: 'read-only company corporate actions API',
  repurchase: 'read-only company share repurchase API',
  top10_holders: 'read-only company institutional ownership API',
  top10_floatholders: 'read-only company institutional ownership API',
  daily_basic: 'read-only company valuation ratios API',
  stk_basic: 'read-only security master and company profile API',
  ipo: 'read-only IPO calendar API',
};

// Dynamic endpoints give no guarantee about adjustment, even for explicit "none".
export const qverisRoutes = declareCapabilities([
  { tool: 'company_performance', when: { data_type: Object.keys(COMPANY_QUERIES) } },
  { tool: 'stock_data', when: { adjust: [undefined], indicators: [undefined] } },
  { tool: 'stock_data_minutes', when: { market_type: ['cn', 'crypto'], indicators: [undefined] } },
  { tool: 'index_data', when: { indicators: [undefined] } },
  ...['finance_news', 'macro_econ', 'company_performance_hk', 'company_performance_us',
    'csi_index_constituents', 'hot_news_7x24'].map(tool => ({ tool, when: {} })),
], undefined, request => Boolean(buildPlan(request.tool, request.args)));

const INDEX_HISTORY = 'read-only stock index historical OHLCV levels API';
/** `global` only selects indices outside China; their history is daily as well. Metadata has no interval. */
const INDEX_PLANS: Readonly<Record<string, { readonly discoveryQuery: string; readonly interval?: string }>> = {
  daily: { discoveryQuery: INDEX_HISTORY, interval: 'daily' },
  weekly: { discoveryQuery: INDEX_HISTORY, interval: 'weekly' },
  monthly: { discoveryQuery: INDEX_HISTORY, interval: 'monthly' },
  global: { discoveryQuery: INDEX_HISTORY, interval: 'daily' },
  basic: { discoveryQuery: 'read-only stock index metadata API' },
  valuation: { discoveryQuery: 'read-only stock index valuation metrics API' },
};

const HOT_NEWS_LIMIT = 30;

function cleanString(value: unknown, maxLength = 400): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength || /[\u0000-\u001f\u007f]/.test(trimmed)) return undefined;
  return trimmed;
}

function cleanSymbol(value: unknown): string | undefined {
  const symbol = cleanString(value, 40)?.toUpperCase();
  if (!symbol || symbol.includes('..') || !/^[A-Z0-9][A-Z0-9._/-]*$/.test(symbol)) return undefined;
  return symbol;
}

function cleanDate(value: unknown): string | undefined {
  const date = cleanString(value, 32);
  if (!date || !/^\d{8}(?:\d{6})?$|^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?$/.test(date)) return undefined;
  return date;
}

function cleanQuery(value: unknown): string | undefined {
  const query = cleanString(value, 200);
  if (!query || /[<>{}]/.test(query)) return undefined;
  return query;
}

function companyPlan(name: string, args: Record<string, unknown>): QverisToolPlan | undefined {
  const dataType = cleanString(args.data_type)?.toLowerCase();
  const statementQueries: Record<string, string> = {
    income: 'read-only company income statement API',
    balance: 'read-only company balance sheet API',
    cashflow: 'read-only company cash flow statement API',
    indicator: 'read-only company financial ratios and key metrics API',
  };
  const discoveryQuery = name === 'company_performance'
    ? (dataType ? COMPANY_QUERIES[dataType] : undefined)
    : (dataType ? statementQueries[dataType] : undefined);
  if (!discoveryQuery) return undefined;
  const symbol = cleanSymbol(args.ts_code);
  if (args.ts_code !== undefined && !symbol) return undefined;

  return {
    title: '公司与财务数据',
    discoveryQuery,
    request: {
      symbol,
      startDate: cleanDate(args.start_date),
      endDate: cleanDate(args.end_date),
      reportPeriod: cleanDate(args.period),
      market: name.endsWith('_hk') ? 'hk' : name.endsWith('_us') ? 'us' : 'cn',
      limit: 20,
    },
  };
}

export function getQverisToolPlan(name: string, args: Record<string, unknown>): QverisToolPlan | undefined {
  return qverisRoutes.supports({ tool: name, args }) ? buildPlan(name, args) : undefined;
}

function buildPlan(name: string, args: Record<string, unknown>): QverisToolPlan | undefined {
  for (const field of ['start_date', 'end_date', 'period', 'start_datetime', 'end_datetime']) {
    if (args[field] !== undefined && args[field] !== null && args[field] !== '' && !cleanDate(args[field])) {
      return undefined;
    }
  }

  if (name === 'stock_data') {
    const market = cleanString(args.market_type, 24)?.toLowerCase();
    const timeframe = cleanString(args.timeframe)?.toLowerCase() || 'daily';
    const symbol = cleanSymbol(args.code);
    if (
      !symbol
      || !market
      || !['cn', 'us', 'hk', 'fx', 'futures', 'fund', 'repo', 'convertible_bond', 'options', 'crypto'].includes(market)
      || !['daily', 'weekly', 'monthly'].includes(timeframe)
    ) return undefined;
    const asset = market === 'crypto' ? 'cryptocurrency' : `${market} market security`;
    return {
      title: '历史行情数据',
      discoveryQuery: `read-only ${asset} historical ${timeframe} OHLCV price API`,
      request: {
        symbol,
        startDate: cleanDate(args.start_date),
        endDate: cleanDate(args.end_date),
        interval: timeframe,
        market,
        limit: 200,
      },
    };
  }

  if (name === 'stock_data_minutes') {
    const market = cleanString(args.market_type, 24)?.toLowerCase();
    const symbol = cleanSymbol(args.code);
    const interval = cleanString(args.freq)?.toLowerCase();
    if (
      !symbol
      || !market
      || !interval
      || !['1min', '1m', '5min', '5m', '15min', '15m', '30min', '30m', '60min', '60m', '1h'].includes(interval)
    ) return undefined;
    return {
      title: '分钟行情数据',
      discoveryQuery: `read-only ${market === 'crypto' ? 'cryptocurrency' : 'stock'} intraday OHLCV API`,
      request: {
        symbol,
        startDate: cleanDate(args.start_datetime),
        endDate: cleanDate(args.end_datetime),
        interval,
        market,
        limit: 500,
      },
    };
  }

  if (name === 'index_data') {
    const dataType = cleanString(args.data_type)?.toLowerCase() || 'daily';
    const symbol = cleanSymbol(args.code);
    const plan = Object.hasOwn(INDEX_PLANS, dataType) ? INDEX_PLANS[dataType] : undefined;
    if (!symbol || !plan) return undefined;
    return {
      title: '指数数据',
      discoveryQuery: plan.discoveryQuery,
      request: {
        symbol,
        startDate: cleanDate(args.start_date),
        endDate: cleanDate(args.end_date),
        interval: plan.interval,
        limit: 200,
      },
    };
  }

  if (name === 'macro_econ') {
    const indicator = cleanString(args.indicator)?.toLowerCase();
    if (!indicator || !['shibor', 'lpr', 'gdp', 'cpi', 'ppi', 'cn_m', 'cn_pmi', 'cn_sf', 'shibor_quote', 'libor', 'hibor'].includes(indicator)) return undefined;
    return {
      title: '宏观经济数据',
      discoveryQuery: `read-only ${indicator} macroeconomic time series API`,
      request: {
        indicator,
        query: indicator,
        startDate: cleanDate(args.start_date),
        endDate: cleanDate(args.end_date),
        limit: 100,
      },
    };
  }

  if (name === 'finance_news') {
    const query = cleanQuery(args.query);
    if (!query) return undefined;
    return {
      title: '财经新闻',
      discoveryQuery: 'read-only financial news search API',
      request: { query, limit: 20 },
    };
  }

  if (name === 'hot_news_7x24') {
    return {
      title: '7x24 财经热点',
      discoveryQuery: 'read-only latest real-time financial market news API',
      request: { query: 'latest financial market news', limit: Number.isInteger(args.limit) && Number(args.limit) > 0 ? Number(args.limit) : HOT_NEWS_LIMIT },
    };
  }

  if (['company_performance', 'company_performance_hk', 'company_performance_us'].includes(name)) {
    return companyPlan(name, args);
  }

  if (name === 'csi_index_constituents') {
    const symbol = cleanSymbol(args.index_code);
    if (!symbol) return undefined;
    return {
      title: '指数成分数据',
      discoveryQuery: 'read-only stock index constituents and weights API',
      request: {
        symbol,
        startDate: cleanDate(args.start_date),
        endDate: cleanDate(args.end_date),
        limit: 500,
      },
    };
  }

  return undefined;
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function formatDate(value: string | undefined, parameter: QverisParameter): string | undefined {
  if (!value) return undefined;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 8) return value;
  const dateOnly = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  const description = `${parameter.type ?? ''} ${parameter.description ?? ''}`.toLowerCase();
  if (description.includes('yyyy-mm-dd') || parameter.type === 'date') return dateOnly;
  if (digits.length >= 14 && /time|datetime/.test(description)) {
    return `${dateOnly} ${digits.slice(8, 10)}:${digits.slice(10, 12)}:${digits.slice(12, 14)}`;
  }
  return digits.slice(0, 8);
}

function marketValue(market?: string): string | undefined {
  const values: Record<string, string> = {
    cn: 'China',
    us: 'US',
    hk: 'Hong Kong',
    crypto: 'crypto',
    fx: 'forex',
  };
  return market ? values[market] ?? market : undefined;
}

function intervalCandidates(interval?: string): string[] {
  const value = interval?.toLowerCase();
  if (!value) return [];
  const mapping: Record<string, string[]> = {
    daily: ['daily', '1day', '1d', 'd'],
    weekly: ['weekly', '1week', '1wk', 'w'],
    monthly: ['monthly', '1month', '1mo', 'm'],
    '1min': ['1min', '1m'],
    '5min': ['5min', '5m'],
    '15min': ['15min', '15m'],
    '30min': ['30min', '30m'],
    '60min': ['60min', '1h'],
  };
  return mapping[value] ?? [value];
}

function chooseEnum(parameter: QverisParameter, candidates: unknown[]): unknown {
  if (!Array.isArray(parameter.enum) || parameter.enum.length === 0) return candidates[0];
  for (const candidate of candidates) {
    const match = parameter.enum.find(value => String(value).toLowerCase() === String(candidate).toLowerCase());
    if (match !== undefined) return match;
  }
  return undefined;
}

function reportPeriodValue(period: string | undefined, parameter: QverisParameter): unknown {
  if (!period) return undefined;
  const annual = period.replace(/\D/g, '').endsWith('1231');
  return chooseEnum(parameter, annual ? ['annual', 'FY', 'year'] : ['quarter', 'quarterly']);
}

function symbolForProvider(symbol: string | undefined, capability: QverisCapability, parameter: QverisParameter, market?: string): string | undefined {
  if (!symbol) return undefined;
  const toolId = capability.tool_id.toLowerCase();
  const description = (parameter.description ?? '').toLowerCase();
  if (toolId.startsWith('eodhd.') || description.includes('eodhd format')) {
    if (market === 'us' && !symbol.includes('.')) return `${symbol}.US`;
  }
  return symbol;
}

function mapParameter(
  parameter: QverisParameter,
  capability: QverisCapability,
  request: CanonicalRequest,
): unknown {
  const name = normalizeName(parameter.name);
  const description = (parameter.description ?? '').toLowerCase();

  if (['symbol', 'ticker', 'tickers', 'code', 'tscode', 'security', 'instrument', 'pair'].includes(name)) {
    return symbolForProvider(request.symbol, capability, parameter, request.market);
  }
  if (name === 's') {
    return symbolForProvider(request.symbol, capability, parameter, request.market);
  }
  if (['query', 'keyword', 'keywords', 'search', 'searchquery', 'topic'].includes(name)) {
    return request.query ?? request.indicator;
  }
  if (name === 'q') {
    if (/ticker|symbol|instrument|security/.test(description)) {
      return symbolForProvider(request.symbol, capability, parameter, request.market);
    }
    return request.query ?? request.indicator ?? request.symbol;
  }
  if (['indicator', 'series', 'seriesid', 'metric'].includes(name)) {
    return request.indicator ?? request.query;
  }
  if (['startdate', 'datefrom', 'fromdate', 'from', 'start', 'filterdatefrom', 'starttime', 'startdatetime'].includes(name)) {
    return formatDate(request.startDate, parameter);
  }
  if (['enddate', 'dateto', 'todate', 'to', 'end', 'filterdateto', 'endtime', 'enddatetime'].includes(name)) {
    return formatDate(request.endDate, parameter);
  }
  if (['interval', 'frequency', 'freq', 'timeframe', 'timespan', 'resolution', 'g'].includes(name)) {
    return chooseEnum(parameter, intervalCandidates(request.interval));
  }
  if (name === 'period') {
    return reportPeriodValue(request.reportPeriod, parameter)
      ?? chooseEnum(parameter, intervalCandidates(request.interval));
  }
  if (['limit', 'count', 'size', 'pagesize', 'pagelimit', 'maxresults'].includes(name)) {
    return request.limit;
  }
  if (name === 'category') return chooseEnum(parameter, ['general', 'business', 'forex', 'crypto']);
  if (['market', 'country', 'region', 'exchange'].includes(name)) return marketValue(request.market);
  if (['fmt', 'format', 'datatype', 'outputformat'].includes(name)) return chooseEnum(parameter, ['json']);

  const start = request.startDate?.replace(/\D/g, '');
  const end = request.endDate?.replace(/\D/g, '');
  if (capability.tool_id.startsWith('eodhd.table.csv.') && start && end) {
    const components: Record<string, string> = {
      a: String(Number(start.slice(4, 6)) - 1),
      b: String(Number(start.slice(6, 8))),
      c: start.slice(0, 4),
      d: String(Number(end.slice(4, 6)) - 1),
      e: String(Number(end.slice(6, 8))),
      f: end.slice(0, 4),
    };
    if (components[name]) return components[name];
  }

  if (parameter.default !== undefined) return parameter.default;
  return undefined;
}

function convertType(value: unknown, parameter: QverisParameter): unknown {
  if (value === undefined) return undefined;
  const type = parameter.type?.toLowerCase();
  if (type === 'number' || type === 'integer') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? (type === 'integer' ? Math.floor(parsed) : parsed) : undefined;
  }
  if (type === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (String(value).toLowerCase() === 'true') return true;
    if (String(value).toLowerCase() === 'false') return false;
    return undefined;
  }
  return value;
}

function mapCapabilityParameters(
  capability: QverisCapability,
  request: CanonicalRequest,
): Record<string, unknown> | undefined {
  const parameters: Record<string, unknown> = {};
  for (const parameter of capability.params ?? []) {
    if (!parameter?.name) continue;
    const value = convertType(mapParameter(parameter, capability, request), parameter);
    if (value !== undefined && value !== '') {
      parameters[parameter.name] = value;
    } else if (parameter.required) {
      return undefined;
    }
  }
  return parameters;
}

/**
 * What the caller asked for, in the words of a note. `market` and `limit` only help
 * to pick an interface, and one without an interval parameter is a daily one.
 */
const REPORTED_FIELDS: readonly { readonly label: string; readonly fields: readonly (keyof CanonicalRequest)[] }[] = [
  { label: '日期范围', fields: ['startDate', 'endDate'] },
  { label: '周期', fields: ['interval'] },
];

/** A field that can be left out without changing what is sent has no parameter in this interface. */
function ignoredFields(capability: QverisCapability, request: CanonicalRequest): string[] {
  const sent = JSON.stringify(mapCapabilityParameters(capability, request));
  return REPORTED_FIELDS
    .filter(({ fields }) => fields.some(field => request[field] !== undefined && request[field] !== 'daily'
      && JSON.stringify(mapCapabilityParameters(capability, { ...request, [field]: undefined })) === sent))
    .map(({ label }) => label);
}

function notesFor(capability: QverisCapability, request: CanonicalRequest): string[] {
  const ignored = ignoredFields(capability, request);
  return [
    ...(ignored.length ? [`所选接口不能按${ignored.join('、')}筛选，返回的数据可能不在所要的范围内，请核对日期`] : []),
    // A report period only ever selects annual or quarterly data, never the period itself.
    ...(request.reportPeriod ? [`所选接口不能指定报告期 ${request.reportPeriod}，请在返回数据里核对日期`] : []),
  ];
}

const ENVELOPE_KEYS = ['data', 'results', 'result'];

/** A call that found nothing: null, an empty list, or an envelope around one. A profile with one empty list in it is data. */
function isEmptyResult(result: unknown): boolean {
  if (isBlank(result)) return true;
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return false;
  const envelope = result as Record<string, unknown>;
  const payload = ENVELOPE_KEYS.filter(key => Object.hasOwn(envelope, key)).map(key => envelope[key]);
  return (payload.length > 0 ? payload : Object.values(envelope)).every(isEmptyResult);
}

function isReadOnlyCapability(capability: QverisCapability): boolean {
  const text = `${capability.tool_id} ${capability.name ?? ''} ${capability.description ?? ''}`.toLowerCase();
  const mutatingAction = /(?:place|submit|create|cancel|modify|update|delete|send|execute|transfer|withdraw|deposit|buy|sell)\s+(?:an?\s+)?(?:order|trade|payment|transaction|account|position|post|message|funds?)/;
  if (mutatingAction.test(text)) return false;

  const requiredNames = new Set(
    (capability.params ?? [])
      .filter(parameter => parameter.required)
      .map(parameter => normalizeName(parameter.name)),
  );
  const hasTradingSide = requiredNames.has('side') || requiredNames.has('orderside');
  const hasTradingAmount = ['quantity', 'qty', 'amount', 'orderquantity'].some(name => requiredNames.has(name));
  return !(hasTradingSide && hasTradingAmount);
}

function safeProviderName(capability: QverisCapability): string {
  const provider = cleanString(capability.provider_name)
    ?? capability.tool_id.split('.')[0]
    ?? 'unknown';
  return provider.replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 80) || 'unknown';
}

function formatExecution(
  plan: QverisToolPlan,
  capability: QverisCapability,
  execution: Awaited<ReturnType<typeof callQverisCapability>>,
  notes: readonly string[],
): string {
  const metadata = {
    provider: safeProviderName(capability),
    capability: cleanString(capability.name) ?? capability.tool_id,
    tool_id: capability.tool_id,
    execution_id: execution.execution_id,
    cost: execution.cost,
    remaining_credits: execution.remaining_credits,
  };
  const result = execution.result ?? null;
  let text = `# ${plan.title}\n\n${notes.map(note => `- ${note}\n`).join('')}${notes.length ? '\n' : ''}`;
  text += `${JSON.stringify({ metadata, result }, null, 2)}\n`;
  if (text.length > 30000) {
    text = `${text.slice(0, 30000)}\n\n[FinanceMCP: Qveris 返回内容已截断]`;
  }
  return text;
}

export async function runQverisForExistingTool(
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const plan = getQverisToolPlan(name, args);
  if (!plan) throw new ProviderError('unsupported', 'Qveris 暂未覆盖该工具或参数组合');

  const sessionId = createQverisSessionId();
  const discovered = await discoverQverisCapabilities({
    query: plan.discoveryQuery,
    limit: 8,
    sessionId,
  });
  if (discovered.results.length === 0) throw new ProviderError('unsupported', 'Qveris 未发现匹配的金融数据能力');

  const inspected = await inspectQverisCapabilities({
    toolIds: discovered.results.map(result => result.tool_id),
    searchId: discovered.search_id,
    sessionId,
  });
  // The search ranks by relevance, and that order decides. Sorting by price would put any cheap, unrelated interface first.
  const relevance = new Map(discovered.results.map((result, index) => [result.tool_id, index]));
  const capabilities = (inspected.results.length ? inspected.results : discovered.results)
    .filter(isReadOnlyCapability)
    .map(capability => ({ capability, parameters: mapCapabilityParameters(capability, plan.request) }))
    .filter((item): item is { capability: QverisCapability; parameters: Record<string, unknown> } => Boolean(item.parameters))
    .sort((left, right) => (relevance.get(left.capability.tool_id) ?? Infinity) - (relevance.get(right.capability.tool_id) ?? Infinity) || 0);

  let selected: typeof capabilities[number] | undefined;
  for (const candidate of capabilities.slice(0, 6)) {
    try {
      const probe = await probeQverisCapability({
        toolId: candidate.capability.tool_id,
        parameters: candidate.parameters,
      });
      if (probe.schema?.valid === false) continue;
      selected = candidate;
      break;
    } catch (error) {
      if (error instanceof ProviderError && error.kind === REQUEST_REJECTED) continue;
      throw error;
    }
  }

  if (!selected) {
    throw new ProviderError('unsupported', 'Qveris 当前候选接口无法匹配现有工具参数');
  }

  // Probe 可检查多个候选；Call 可能计费，因此每次 MCP 调用最多执行一次。
  const execution = await callQverisCapability({
    toolId: selected.capability.tool_id,
    searchId: discovered.search_id,
    parameters: selected.parameters,
    sessionId,
  });
  if (execution.success === false) {
    throw new ProviderError(REQUEST_REJECTED, 'Qveris Provider 未返回可用结果');
  }
  if (isEmptyResult(execution.result)) throw new ProviderError('empty', 'Qveris 没有返回数据', undefined, '没有返回数据');
  return formatExecution(plan, selected.capability, execution, notesFor(selected.capability, plan.request));
}
