import { matchesCapability, type Capability, type SourceProvider, type ToolDefinition } from '../providers/extension.js';

/** Old providers without metadata must not lose options. Execution still calls supports(). */
function variants(tool: string, sources: readonly SourceProvider[]): Capability[] {
  return sources.filter(p => p.tools.includes(tool)).flatMap(p => {
    const rules = p.capabilities?.filter(row => row.tool === tool);
    return rules?.length ? rules : [{ tool, when: {} }];
  });
}

type Property = { enum?: string[]; description?: string; [key: string]: unknown };
type Properties = Record<string, Property>;

const marketExamples: Record<string, string> = {
  cn: '600570.SH', us: 'AAPL', hk: '00700.HK', fx: 'USDCNH.FXCM', futures: 'CU2501.SHF',
  fund: '159919.SZ', repo: '204001.SH', convertible_bond: '113008.SH', options: '10001313.SH',
  crypto: 'BTCUSDT (USD→USDT)',
};
const labels: Record<string, string> = {
  forecast: '业绩预告', express: '快报', indicators: '财务指标', dividend: '分红',
  mainbz: '主营', holder_number: '股东人数', holder_trade: '股东增减持', managers: '管理层',
  audit: '审计', company_basic: '公司简介', balance_basic: '核心资产负债表', balance_all: '完整资产负债表',
  cashflow_basic: '核心现金流量表', cashflow_all: '完整现金流量表', income_basic: '核心利润表',
  income_all: '完整利润表', share_float: '解禁', repurchase: '回购', top10_holders: '十大股东',
  top10_floatholders: '十大流通股东', pledge_stat: '质押统计', pledge_detail: '质押明细',
  daily_basic: '每日估值', stk_basic: '股票资料', ipo: '新股发行',
  cn_m: '货币供应', cn_pmi: '采购经理指数', cn_sf: '社融', shibor_quote: '银行报价',
  daily: '日线', weekly: '周线', monthly: '月线', global: '国际指数', basic: '资料', valuation: '估值',
};

const titles: Record<string, string> = {
  stock_data_minutes: '分钟K线，支持1/5/15/30/60分钟',
  stock_data: '历史行情', index_data: '指数数据', company_performance: 'A股公司与财务',
  macro_econ: '宏观经济序列', finance_news: '按关键词检索财经新闻',
};

function allows(row: Capability, key: string, value: string): boolean {
  return !row.when[key] || row.when[key].includes(value);
}

const LEAN_INDICATORS = '空格分隔，参数可省，如macd rsi(6,12) boll kdj ma(5,10,20)；自写公式用分号隔开，如x: close/ma(close,20)-1；更多名称用data_api_search查';

/** Preserve relationships between markets and optional features even on simple MCP clients. */
function stockHints(props: Properties, rows: Capability[]): void {
  const markets = props.market_type.enum!;
  props.code.description = markets.map(value => value + '=' + (marketExamples[value] ?? value)).join(' ');
  const names: Record<string, string> = { cn: 'A股', hk: '港股', us: '美股', crypto: '加密', repo: '逆回购', fx: '外汇' };
  props.market_type.description = markets.filter(m => names[m]).map(m => m + '=' + names[m]).join(' ');
  const scope = (predicate: (row: Capability) => boolean) =>
    markets.filter(m => rows.some(row => allows(row, 'market_type', m) && predicate(row)));
  const only = (allowed: string[]) => (allowed.length === markets.length ? '' : '仅' + allowed.join('/') + '。');
  const indicators = scope(row => !row.when.indicators);
  if (indicators.length) props.indicators.description = only(indicators) + LEAN_INDICATORS;
  else delete props.indicators;
  const longer = scope(row => allows(row, 'timeframe', 'weekly'));
  props.timeframe.description = '默认日线' + (longer.length && longer.length < markets.length ? '，周月线仅' + longer.join('/') : '');
  const adjustable = scope(row => allows(row, 'adjust', 'qfq'));
  const unadjusted = scope(row => allows(row, 'adjust', 'none'));
  if (adjustable.length || (unadjusted.length && unadjusted.length < markets.length)) {
    props.adjust.description = [
      adjustable.length ? 'qfq=前复权 hfq=后复权 ' + only(adjustable) : '',
      'none=不复权 ' + only(unadjusted),
      rows.some(row => row.when.adjust?.length === 1 && row.when.adjust.includes(undefined))
        ? '省略时复权口径由实际接口决定' : 'A股默认qfq，其他默认none',
    ].join('');
  } else delete props.adjust;
}

function scopeIndicators(props: Properties, rows: Capability[], key: string): void {
  const values = props[key].enum!;
  const supported = values.filter(value => rows.some(row => allows(row, key, value) && !row.when.indicators));
  if (!supported.length) delete props.indicators;
  else props.indicators.description = (supported.length === values.length ? '' : '仅' + supported.join('/') + '。') + LEAN_INDICATORS;
}

/** Only rewrite tools with a curated business vocabulary. Never edit shared definitions. */
export function leanSchema(tool: ToolDefinition, sources: readonly SourceProvider[]): ToolDefinition {
  if (!Object.hasOwn(titles, tool.name)) return tool;
  const rows = variants(tool.name, sources);
  if (!rows.length) return tool;
  const props = structuredClone(tool.inputSchema.properties) as Properties;
  if (tool.name === 'stock_data_minutes') props.market_type.enum = ['cn', 'crypto'];
  const required = new Set((tool.inputSchema.required ?? []) as string[]);
  for (const [key, field] of Object.entries(props)) {
    if (field.enum && key !== 'view') {
      field.enum = field.enum.filter(value => rows.some(row => allows(row, key, value)));
      const meanings = field.enum.filter(value => labels[value]).map(value => value + '=' + labels[value]);
      if (meanings.length) field.description = meanings.join(' ');
      else delete field.description;
    }
    if (rows.every(row => row.input?.arg === key)) required.add(key);
  }
  if (props.start_date) props.start_date.description = '起始 YYYYMMDD';
  if (props.end_date) props.end_date.description = '截止 YYYYMMDD';
  if (props.view) props.view.description = '默认auto，compact窄屏，full完整';
  switch (tool.name) {
    case 'stock_data': stockHints(props, rows); break;
    case 'stock_data_minutes': {
      const markets = props.market_type.enum!;
      props.code.description = markets.map(value => value + '=' + marketExamples[value]).join(' ');
      props.market_type.description = markets.map(m => m === 'cn' ? 'cn=A股，北京时间' : 'crypto=加密，UTC').join(' ');
      props.start_datetime.description = '如 2026-01-05 09:30:00 或 20260105093000，可带时区';
      scopeIndicators(props, rows, 'market_type');
      break;
    }
    case 'index_data':
      props.code.description = '指数代码，如000300.SH';
      props.data_type.description += '，默认daily';
      scopeIndicators(props, rows, 'data_type');
      break;
    case 'company_performance':
      props.ts_code.description = '如600570.SH';
      props.period.description = '报告期YYYYMMDD，优先于日期范围，查某一期财报用它';
      if (props.data_type.enum!.includes('ipo')) props.start_date.description += '，财报按公告日，IPO按上网发行日';
      if (!rows.some(row => row.asOf)) {
        delete props.as_of;
        delete props.source;
      }
      break;
    case 'finance_news': props.query.description = '多个关键词用空格分隔'; break;
  }
  return {
    ...tool, description: titles[tool.name],
    inputSchema: { ...tool.inputSchema, properties: props, required: [...required] },
  };
}

/** Detail level never widens the executable contract. Keep the old wording when no restriction applies. */
export function scopedSchema(tool: ToolDefinition, sources: readonly SourceProvider[], concise: boolean, full: boolean): ToolDefinition {
  const projected = leanSchema(tool, sources);
  if (concise || projected === tool) return projected;
  const props = projected.inputSchema.properties as Properties;
  if (tool.name === 'company_performance' && !props.as_of) {
    // Hide new opt-in fields without shortening the legacy full description.
    const { as_of, source, ...properties } = tool.inputSchema.properties as Properties;
    tool = { ...tool, inputSchema: { ...tool.inputSchema, properties } };
  }
  const original = tool.inputSchema.properties as Properties;
  const restricted = Object.entries(original).some(([key, field]) =>
    !props[key] || (field.enum && props[key].enum?.length !== field.enum.length))
    || (tool.name === 'stock_data_minutes' && props.market_type.enum!.length < 2)
    || (props.market_type && variants(tool.name, sources).some(row => row.when.indicators));
  if (!restricted) return tool;
  if (!full) return projected;
  for (const key of ['start_date', 'end_date', 'period', 'view', 'query']) {
    if (props[key] && original[key]) props[key] = original[key];
  }
  if (props.indicators && original.indicators?.description) {
    props.indicators.description = props.indicators.description?.replace(LEAN_INDICATORS, original.indicators.description);
  }
  return projected;
}

/** Explain impossible combinations locally, including stale calls from a cached list. */
export function capabilityHint(tool: ToolDefinition, args: Record<string, unknown>, sources: readonly SourceProvider[]): string | undefined {
  if (!Object.hasOwn(titles, tool.name)) return;
  // The router must report an uncovered historical source as such, even for a stale tool list.
  if (tool.name === 'company_performance' && args.as_of !== undefined) return;
  const rows = variants(tool.name, sources);
  const input = rows[0]?.input;
  if (input && rows.every(row => row.input?.arg === input.arg) && !String(args[input.arg] ?? '').trim()) {
    return '请填写 ' + input.arg + '，如' + input.example;
  }
  if (!rows.length || rows.some(row => matchesCapability(row, { tool: tool.name, args }))) return;
  const props = leanSchema(tool, sources).inputSchema.properties as Properties;
  const hints: string[] = [];
  for (const [key, field] of Object.entries(props)) {
    if (key === 'view') continue;
    if (field.enum) hints.push(key + '=' + field.enum.join('|'));
    if (field.description && ['code', 'ts_code', 'timeframe', 'adjust', 'indicators'].includes(key)) hints.push(key + ' ' + field.description);
  }
  if ('indicators' in args && !props.indicators) hints.push('请去掉 indicators');
  if ('adjust' in args && !props.adjust) hints.push('当前数据源不支持指定 adjust，请更换数据源或去掉 adjust');
  return '当前数据源不支持该参数组合。' + hints.join('。');
}
