/** Gildata's daily quotes as price history: kept locally, adjusted, put together to weeks and months. */
import { planIndicators, prepareStockDataRequest, toStockDataArgs, dateRange, withHistory, type PreparedQuotes } from '../../tools/stockDataDetail/request.js';
import type { FactorPlan } from '../../factors/request.js';
import { dailyQuote } from '../../quotes/contract.js';
import { readHistories, type Fetched } from '../../quotes/history.js';
import { referenceFields, type IndexLevels } from '../../quotes/references.js';
import { addDays, daysBetween, isOpenDay, marketToday } from '../../quotes/sessions.js';
import { accessScope, currentStore } from '../../quotes/store.js';
import { ADJUST_LABELS, barNotices, factorMeta, factorsOf, plainNumber } from '../../quotes/table.js';
import { adjustFields, adjustmentNotes, factorChain, firstBarFrom, likelySplit, resample, withVwap, type Fields } from '../../quotes/transform.js';
import type { Bars, BarRequest, Groups, PanelResult, Timeframe, Universe } from '../../quotes/types.js';
import { invalidInput } from '../../utils/failure.js';
import { INDEX_DATA_TYPES, normalizeFinancialCode, normalizeOptionalEnumInput } from '../../utils/inputValidation.js';
import { inParallel } from '../../utils/parallel.js';
import type { BarSource } from '../extension.js';
import { type ColumnMeta, type DataTable, type ProviderContext, ProviderError, type ProviderResult, type ToolRequest } from '../types.js';
import { GILDATA_CREDENTIAL, type UpstreamResult } from './client.js';
import { TOOL_MAPPINGS, type ToolMapping } from './mappings.js';
import { currencyOf, normalizeMapped, totalOf } from './normalize.js';
import type { SymbolResolver } from './symbols.js';

type Cells = Readonly<Record<string, unknown>>;
type QuoteRow = Cells & { readonly time: string };

interface QuoteMarket {
  readonly mapping: ToolMapping;
  readonly param: string;
  /** `pre_close` is the ex-rights price, which gives the adjustment factor. */
  readonly exRights?: true;
  readonly adjust?: 'qfq';
  /** Turnover divided by volume is not a price. */
  readonly level?: true;
}

const mappingFor = (api: string) => TOOL_MAPPINGS.find(mapping => mapping.api === api)!;
const MARKETS: Readonly<Record<string, QuoteMarket>> = {
  cn: { mapping: mappingFor('StockDailyQuote'), param: 'stockObject', exRights: true, adjust: 'qfq' },
  hk: { mapping: mappingFor('HKStockDailyQuotes'), param: 'stockObject', exRights: true },
  // On the day of a US split the previous close is the unadjusted one.
  us: { mapping: mappingFor('USStockDailyQuotes'), param: 'stockObject' },
  index: { mapping: mappingFor('IndexDailyQuote'), param: 'indexObject', level: true },
};

const FIELDS: Readonly<Record<string, string>> = {
  open: 'open', high: 'high', low: 'low', close: 'close', volume: 'volume', amount: 'amount', turnover: 'turnover_rate', cap: 'market_cap',
};
/** Shenwan levels stand in for the sector, industry and subindustry of the WorldQuant paper. */
const SHENWAN_LEVELS: Readonly<Record<string, string>> = { 一级行业: 'sector', 二级行业: 'industry', 三级行业: 'subindustry' };
/** The most rows the interface returns at once, and the most securities it takes. */
const PAGE_SIZE = 5000;
const PER_CALL = 50;
const PARALLEL = 6;
/** 20 years of 50 securities. Only an answer that never ends reaches it. */
const MAX_PAGES = 50;

const WEEKDAY_SHARE = 5 / 7;

const compact = (value: unknown) => String(value ?? '').slice(0, 10).replaceAll('-', '');
const dashed = (date: string) => `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
const digits = (code: string) => code.replace(/\.\w+$/, '').replace(/^0+(?=\d)/, '');

/** A halted stock is reported with a row per day and no trades; other sources leave those days out, and so do charts. */
const traded = (row: Cells) => row.close !== null && !(row.suspended === '是' || (row.volume === 0 && row.amount === 0));

export interface QuoteDependencies {
  readonly now?: () => number;
  readonly call: (api: string, params: Record<string, unknown>, ctx: ProviderContext) => Promise<readonly UpstreamResult[]>;
  readonly symbols: SymbolResolver;
}

export interface GildataQuotes extends BarSource {
  /** Serves stock_data and index_data. */
  table(request: ToolRequest, ctx: ProviderContext): Promise<ProviderResult>;
}

export function createGildataQuotes({ call, symbols, now = Date.now }: QuoteDependencies): GildataQuotes {
  async function fetchPages(market: QuoteMarket, objects: readonly string[], start: string, end: string, ctx: ProviderContext): Promise<Fetched<QuoteRow & { readonly code?: unknown }>> {
    const { mapping, param } = market;
    const rows: QuoteRow[] = [];
    let expected: number | undefined;
    for (let pageNo = 1; pageNo <= MAX_PAGES; pageNo += 1) {
      const [result] = await call(mapping.api, {
        [param]: objects, ...(mapping.api === 'StockDailyQuote' && { restorationStatus: '3' }), beginDate: dashed(start), endDate: dashed(end), pageNo, pageSize: PAGE_SIZE,
      }, ctx);
      if (!result?.rows?.length) return { rows, truncated: expected !== undefined && rows.length < expected };
      const page = normalizeMapped(result, mapping).table.rows;
      if (market === MARKETS.cn) checkRawQuotes(page, objects);
      rows.push(...page.map(row => ({ ...row, time: compact(row.trade_date) })));
      expected = totalOf(result) ?? expected;
      if (expected === undefined ? result.rows.length < PAGE_SIZE : rows.length >= expected) return { rows };
    }
    return { rows, truncated: true };
  }

  /** Rows of each code, oldest first. */
  async function readRows(name: string, codes: readonly string[], start: string, end: string, ctx: ProviderContext): Promise<readonly Fetched<QuoteRow>[]> {
    const market = MARKETS[name];
    const { recall, api } = market.mapping;
    const scope = accessScope(ctx.credential(GILDATA_CREDENTIAL.field) ?? '');
    const histories = await readHistories<QuoteRow>(currentStore(), {
      keys: codes.map(code => ['gildata', scope, api, code].join('|')),
      start,
      end,
      finalUntil: addDays(marketToday(name, now()), -1),
      async fetch(from, to) {
        const objects = recall ? await Promise.all(codes.map(code => symbols.resolveSymbol(recall, { api, param: market.param, keyword: code }, ctx))) : codes;
        const { rows, truncated } = await fetchPages(market, objects, from, to, ctx);
        if (codes.length === 1) return [{ rows, truncated }];
        const identifier = market === MARKETS.cn ? (code: string) => code.toUpperCase() : digits;
        const byCode = new Map(codes.map(code => [identifier(code), [] as QuoteRow[]]));
        rows.forEach(row => byCode.get(identifier(String(row.code)))?.push(row));
        return codes.map(code => ({ rows: byCode.get(identifier(code))!, truncated }));
      },
    });
    if (market === MARKETS.cn) histories.forEach(({ rows }, i) => checkRawQuotes(rows, [codes[i]]));
    return histories;
  }

  async function indexLevels(code: string, { start, end }: BarRequest, ctx: ProviderContext): Promise<IndexLevels> {
    const [{ rows }] = await readRows('index', [code], start, end, ctx);
    const read = (name: string) => Float64Array.from(rows, row => (typeof row[name] === 'number' ? row[name] : NaN));
    return { times: rows.map(row => row.time), open: read('open'), close: read('close') };
  }

  async function toBars(request: BarRequest, all: readonly QuoteRow[], levels: (code: string) => Promise<IndexLevels>): Promise<{ bars: Bars; rows: readonly QuoteRow[] } | undefined> {
    const market = MARKETS[request.market];
    const rows = all.filter(traded);
    if (rows.length === 0) return undefined;
    const times = rows.map(row => row.time);
    const read = (key: string) => Float64Array.from(rows, row => (typeof row[key] === 'number' ? row[key] : NaN));
    const plain: Fields = Object.fromEntries(Object.entries(FIELDS).map(([name, key]) => [name, read(key)]).filter(([, values]) => (values as Float64Array).some(Number.isFinite)));
    const raw = market.level ? plain : withVwap(plain);
    // Preserve unadjusted A-share daily stock_data when no basis is requested.
    const adjust = request.adjust ?? (request.displayStart !== undefined ? 'none' : market.adjust ?? 'none');
    const first = Math.max(0, times.findIndex(time => time >= (request.displayStart ?? request.start)));
    const withFactor = Boolean(request.fields?.has('factor'));
    const exRights = market.exRights && (adjust !== 'none' || withFactor) ? read('pre_close') : undefined;
    const chain = exRights && factorChain(raw.close, undefined, exRights, adjust === 'none' ? 'panel' : 'complete');
    if (request.adjust && request.adjust !== 'none' && !chain) {
      throw new ProviderError('unsupported', '无法复权', undefined, '缺少除权昨收价，无法按指定口径复权');
    }
    const split = adjust === 'none' && !withFactor && !market.level ? likelySplit(raw) : -1;
    const reference = await referenceFields(request.fields, times, async code => (request.market === 'cn' ? levels(code) : undefined));
    const currency = currencyOf({ rows }) ?? market.mapping.fallbackCurrency;
    const bars: Bars = {
      code: request.code, times,
      fields: { ...(chain ? adjustFields(raw, chain.factor, adjust, first) : raw), ...reference.fields, ...(withFactor && chain && { factor: chain.factor }) },
      ...(adjust === 'hfq' && chain && { adjustmentBase: times[first] }),
      ...(withFactor && exRights && adjust === 'none' && { adjustmentInputs: { exRights } }),
      units: { volume: '股', amount: currency ?? '未标注币种' }, adjust: chain ? adjust : 'none', live: isOpenDay(request.market, times[times.length - 1], now()),
      notes: [
        ...adjustmentNotes(chain),
        ...(!currency ? ['上游没有给出唯一币种，价格和金额未标注币种'] : []),
        ...(adjust !== 'none' && !chain ? ['有的交易日缺少除权昨收价，价格未复权'] : []),
        ...(split > 0 ? [`${dashed(times[split])} 价格突变而成交额没有，多半是拆股；跨过这一天的指标会失真${market.exRights ? '，可以加 adjust=qfq' : ''}`] : []),
        ...reference.notes,
      ],
    };
    return { bars, rows };
  }

  function prepare({ tool, args }: ToolRequest): PreparedQuotes & { readonly plan: FactorPlan } {
    if (tool === 'stock_data') {
      const input = toStockDataArgs(args);
      return prepareStockDataRequest({ ...input, end_date: input.end_date ?? marketToday(input.market_type, now()) });
    }
    const timeframe = (normalizeOptionalEnumInput(args.data_type, INDEX_DATA_TYPES, 'data_type') ?? 'daily') as Timeframe;
    const range = dateRange({ start_date: args.start_date as string | undefined, end_date: (args.end_date as string | undefined) ?? marketToday('index', now()) }, 'index', timeframe);
    const plan = planIndicators(args.indicators);
    return { plan, start: range.start, request: withHistory({ code: normalizeFinancialCode(args.code, { maxLength: 32 }), market: 'index', timeframe, ...range }, plan) };
  }

  return {
    async table(toolRequest, ctx) {
      const { plan, request, start } = prepare(toolRequest);
      const market = MARKETS[request.market];
      if (!market) throw invalidInput(`恒生聚源不支持 market_type=${request.market}`);
      const [{ rows: all, truncated }] = await readRows(request.market, [request.code], request.start, request.end, ctx);
      const found = await toBars(request, all, code => indexLevels(code, request, ctx));
      const bars = found && resample(found.bars, request.timeframe);
      const first = bars ? firstBarFrom(bars.times, start) : 0;
      if (!found || !bars || first >= bars.times.length) throw new ProviderError('empty', `聚源没有 ${request.code} 在这段时间的行情，请检查代码和日期`);

      const factors = await factorsOf(plan, bars, request, start, found.rows.map(row => row.close));
      const newest = bars.times.length - 1;
      const daily = request.timeframe === 'daily';
      const columns = quoteColumns(market.mapping, found.rows, daily);
      const rows = Array.from({ length: newest - first + 1 }, (_, back) => {
        const index = newest - back;
        const values = factors.values(back).map((value, slot) => [`f${slot}`, value]);
        return { ...(daily ? dailyRow(found.rows[index], bars, index) : periodRow(bars, index)), ...Object.fromEntries(values) };
      });
      const kind = market.exRights ? `（${ADJUST_LABELS[bars.adjust]}）` : '';
      const table: DataTable = {
        title: `${market.mapping.title.replace('日', { daily: '日', weekly: '周', monthly: '月' }[request.timeframe as 'daily'])}${kind}`,
        columns: [...columns, ...factorMeta(factors)],
        rows,
      };
      const notices = barNotices({ ...bars, notes: [...bars.notes, ...(truncated ? ['数据太多，没有取全，请缩短日期'] : [])] }, request.timeframe);
      const legend = factors.legend.split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2).replaceAll('**', ''));
      return {
        kind: 'tables', tables: [table], quote: dailyQuote(request, bars, start, Boolean(truncated)),
        notes: [...notices.split('\n').filter(Boolean).map(line => line.replace(/^> /, '')), ...legend],
      };
    },

    markets: Object.keys(MARKETS),
    supports: ({ market, timeframe, adjust }) => market in MARKETS && !timeframe.endsWith('min')
      && ((adjust ?? 'none') === 'none' || MARKETS[market].exRights === true),
    async bars(request, ctx) {
      const [{ rows }] = await readRows(request.market, [request.code], request.start, request.end, ctx);
      const found = await toBars(request, rows, code => indexLevels(code, request, ctx));
      if (!found) throw new ProviderError('empty', `聚源没有 ${request.code} 在这段时间的行情`);
      return resample(found.bars, request.timeframe);
    },
    async panel(requests, deadline, ctx): Promise<PanelResult | undefined> {
      const [{ market, timeframe, start, end }] = requests;
      if (market !== 'cn' || timeframe !== 'daily') return undefined;
      // As many securities as fit on one page, so that no call waits for a second one.
      const size = Math.max(1, Math.min(PER_CALL, Math.floor(PAGE_SIZE / (daysBetween(start, end) * WEEKDAY_SHARE + 1))));
      const parts = Array.from({ length: Math.ceil(requests.length / size) }, (_, index) => requests.slice(index * size, (index + 1) * size));
      const { results, done } = await inParallel(parts, PARALLEL, deadline, part => readRows(market, part.map(({ code }) => code), start, end, ctx));
      if (done < parts.length) return { bars: [], unfinished: `还差 ${requests.length - done * size} 只` };
      const levels = new Map<string, ReturnType<typeof indexLevels>>();
      const level = (code: string) => levels.get(code) ?? levels.set(code, indexLevels(code, requests[0], ctx)).get(code)!;
      return { bars: await Promise.all(results.flat().map(async ({ rows }, index) => (await toBars(requests[index], rows, level))?.bars)) };
    },
    universes: '指数代码如 000300.SH（当时的成分股）',
    async universe(name, date, ctx): Promise<Universe | undefined> {
      const code = name.trim().toUpperCase();
      if (!/^\w{4,}\.(?:SH|SZ|CSI|SI)$/.test(code)) return undefined;
      const [result] = await call('IndexConstituentStocks', { indexObject: [code], endDate: dashed(date), pageNo: 1, pageSize: PAGE_SIZE }, ctx);
      const members = (result?.rows ?? []).map(row => String(row.stockgilcode ?? '')).filter(member => /^\d{6}\.(?:SH|SZ|BJ)$/.test(member));
      return members.length > 0 ? { label: `${code} 成分股（${members.length} 只）`, market: 'cn', codes: [...new Set(members)], asOf: date } : undefined;
    },
    async groups(codes, market, _date, ctx): Promise<Groups | undefined> {
      if (market !== 'cn') return undefined;
      const levels = new Map<string, Map<string, string>>();
      for (let from = 0; from < codes.length; from += PER_CALL) {
        const [result] = await call('StockBelongIndustry', { stockObject: codes.slice(from, from + PER_CALL), standard: ['38'], pageNo: 1, pageSize: PAGE_SIZE }, ctx);
        for (const row of result?.rows ?? []) {
          const level = SHENWAN_LEVELS[String(row.classification)];
          const code = String(row.gilcode);
          if (level) levels.set(code, (levels.get(code) ?? new Map()).set(level, String(row.industryName)));
        }
      }
      const read = (level: string) => codes.map(code => levels.get(code)?.get(level) ?? '');
      return { sector: read('sector'), industry: read('industry'), subindustry: read('subindustry') };
    },
  };
}

const CURRENCY_KEYS = new Set(['currency']);
function checkRawQuotes(rows: readonly Cells[], codes: readonly string[]) {
  const allowed = new Set(codes.map(code => code.toUpperCase()));
  for (const row of rows) {
    if (!allowed.has(String(row.code).toUpperCase())) {
      throw new ProviderError('invalid_response', '聚源返回的证券代码缺失或不匹配', undefined, '返回的证券代码缺失或不匹配');
    }
    if (row.adjustment != null && !['3', '不复权'].includes(String(row.adjustment))) {
      throw new ProviderError('invalid_response', '聚源未返回请求的不复权日线', undefined, '上游复权口径与请求不符');
    }
  }
}
const PERIOD_KEYS = new Set(['trade_date', 'open', 'high', 'low', 'close', 'volume', 'amount']);

/** Columns by the mapping's rules, without those that hold nothing. */
function quoteColumns(mapping: ToolMapping, rows: readonly QuoteRow[], daily: boolean): ColumnMeta[] {
  const currency = currencyOf({ rows }) ?? mapping.fallbackCurrency;
  return mapping.columns
    .filter(({ key }) => key !== 'adjustment' && !CURRENCY_KEYS.has(key) && (daily ? rows.some(row => row[key] !== null && row[key] !== undefined) : PERIOD_KEYS.has(key)))
    .map(({ key, label, unit, type, priority }) => ({ key, label, type, priority, ...(unit === 'currency' ? currency && { unit: currency } : unit && { unit }) }));
}

const SCALED = ['open', 'high', 'low', 'close', 'pre_close', 'change', 'avg_price'];
const PRICE_DECIMALS = 4;

function dailyRow(row: QuoteRow, bars: Bars, index: number): Cells {
  if (bars.adjust === 'none') return row;
  const ratio = bars.fields.close[index] / Number(row.close);
  return { ...row, ...Object.fromEntries(SCALED.filter(key => typeof row[key] === 'number').map(key => [key, Number(plainNumber(Number(row[key]) * ratio, PRICE_DECIMALS))])) };
}

function periodRow({ times, fields }: Bars, index: number): Cells {
  const read = (name: string, decimals: number) => (Number.isFinite(fields[name]?.[index]) ? Number(plainNumber(fields[name][index], decimals)) : null);
  return {
    trade_date: dashed(times[index]), open: read('open', PRICE_DECIMALS), high: read('high', PRICE_DECIMALS), low: read('low', PRICE_DECIMALS), close: read('close', PRICE_DECIMALS),
    volume: read(fields.raw_volume ? 'raw_volume' : 'volume', 0), amount: read('amount', 2),
  };
}
