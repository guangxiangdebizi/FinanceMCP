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
  stock_data: '历史行情', index_data: '指数数据', company_performance: 'A股公司与财务',
  macro_econ: '宏观经济序列', finance_news: '按关键词检索财经新闻',
};

function allows(row: Capability, key: string, value: string): boolean {
  return !row.when[key] || row.when[key].includes(value);
}

/** Preserve relationships between markets and optional features even on simple MCP clients. */
function stockHints(props: Properties, rows: Capability[]): void {
  const markets = props.market_type.enum!;
  props.code.description = markets.map(value => value + '=' + (marketExamples[value] ?? value)).join(' ');
  const names: Record<string, string> = { cn: 'A股', hk: '港股', us: '美股', crypto: '加密', repo: '逆回购', fx: '外汇' };
  props.market_type.description = markets.filter(m => names[m]).map(m => m + '=' + names[m]).join(' ');
  const scope = (predicate: (row: Capability) => boolean) =>
    markets.filter(m => rows.some(row => allows(row, 'market_type', m) && predicate(row)));
  const indicators = scope(row => !row.when.indicators);
  if (!indicators.length) delete props.indicators;
  else {
    const prefix = indicators.length === markets.length ? '' : '仅' + indicators.join('/') + '。';
    props.indicators.description = prefix + '空格分隔，需参数，如macd(12,26,9) rsi(14) kdj(9,3,3) boll(20,2) ma(10)';
  }
  const longer = scope(row => allows(row, 'timeframe', 'weekly'));
  const hints = ['默认日线'];
  if (longer.length && longer.length < markets.length) hints.push('周月线仅' + longer.join('/'));
  const combined = scope(row => allows(row, 'timeframe', 'weekly') && !row.when.indicators);
  if (longer.length && indicators.length && combined.length < longer.length) {
    hints.push(combined.length ? '周月线指标仅' + combined.join('/') : '周月线不带指标');
  }
  props.timeframe.description = hints.join('，');
}

/** Only rewrite tools with a curated business vocabulary. Never edit shared definitions. */
export function leanSchema(tool: ToolDefinition, sources: readonly SourceProvider[]): ToolDefinition {
  if (!Object.hasOwn(titles, tool.name)) return tool;
  const rows = variants(tool.name, sources);
  if (!rows.length) return tool;
  const props = structuredClone(tool.inputSchema.properties) as Properties;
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
    case 'index_data':
      props.code.description = '指数代码，如000300.SH';
      props.data_type.description += '，默认daily';
      break;
    case 'company_performance':
      props.ts_code.description = '如600570.SH';
      props.period.description = '报告期YYYYMMDD，优先于日期范围，查某一期财报用它';
      if (props.data_type.enum!.includes('ipo')) props.start_date.description += '，财报按公告日，IPO按上网发行日';
      break;
    case 'finance_news': props.query.description = '多个关键词用空格分隔'; break;
  }
  return {
    ...tool, description: titles[tool.name],
    inputSchema: { ...tool.inputSchema, properties: props, required: [...required] },
  };
}

/** Explain impossible combinations locally, including stale calls from a cached list. */
export function capabilityHint(tool: ToolDefinition, args: Record<string, unknown>, sources: readonly SourceProvider[]): string | undefined {
  if (!Object.hasOwn(titles, tool.name)) return;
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
    if (field.description && ['code', 'ts_code', 'timeframe', 'indicators'].includes(key)) hints.push(key + ' ' + field.description);
  }
  if ('indicators' in args && !props.indicators) hints.push('请去掉 indicators');
  return '当前数据源不支持该参数组合。' + hints.join('。');
}
