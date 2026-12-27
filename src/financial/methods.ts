import { adjustments, cashBridge } from './cashBridge.js';
import { normalizeFact, type Normalized, type StatementFact } from './facts.js';
import { ratio } from './ratios.js';
import { isIsoDay, visibleOn } from './time.js';
import { convertUnit } from '../utils/units.js';

interface Method {
  id: string;
  version: string;
  title: string;
  aliases: readonly string[];
  definition: string;
  reference: string;
  period: 'annual' | 'instant';
  required: readonly string[];
  optional: readonly string[];
  example: string;
  calculate: (lines: Map<string, Normalized>, prior?: Map<string, Normalized>) => object;
}

export const methods: readonly Method[] = [
  {
    id: 'current_ratio', version: 'v1', title: '流动比率', aliases: ['流动性', '短期偿债能力', 'current ratio'],
    definition: '流动资产 / 流动负债（倍）。分母为零不计算。只适用于区分流动和非流动项目的合并资产负债表。',
    reference: 'https://www.sec.gov/Archives/edgar/vprr/0602/06022524.pdf#page=35',
    period: 'instant', required: ['current_assets', 'current_liabilities'], optional: [],
    example: 'current_assets=12, current_liabilities=8 => 1.500000',
    calculate: lines => ({ ratio: ratio(lines.get('current_assets')!.normalized!, lines.get('current_liabilities')!.normalized!) }),
  },
  {
    id: 'cash_flow_bridge', version: 'v1', title: '合并净利润到经营现金流的间接法核对',
    aliases: ['现金流桥', '利润质量', '回款', '存货', '现金转化', 'cash flow bridge', 'cash conversion'],
    definition: '经营现金流 = 合并净利 + 已列带符号调整 + 未解释残差。合计仅用于核对；现金转化倍数 = 经营现金流 / 合并净利。',
    reference: 'https://www.sec.gov/Archives/edgar/data/1045810/000104581025000023/nvda-20250126.htm',
    period: 'annual', required: ['net_income', 'operating_cash_flow'], optional: [...adjustments, 'total_adjustments'],
    example: 'net_income=10, receivables=-3, operating_cash_flow=6 => residual=-1',
    calculate: cashBridge,
  },
];

export const sectors = ['nonfinancial', 'financial', 'unknown'] as const;
interface Input {
  sector: typeof sectors[number];
  as_of: string;
  observed_by?: string;
  records: StatementFact[];
  previous?: StatementFact[];
}

function prepare(method: Method, input: Input, records: StatementFact[]) {
  const allowed = new Set([...method.required, ...method.optional]);
  const lines = new Map<string, Normalized>();
  const reasons = new Set<string>();
  const missing = new Set<string>();
  const first = records[0];
  const aligned = ['issuer', 'start', 'end', 'currency', 'version', 'filed', 'source', 'origin'] as const;
  for (const fact of records) {
    const row = normalizeFact(fact);
    if (!allowed.has(fact.concept)) reasons.add('unsupported_concept:' + fact.concept);
    if (lines.has(fact.concept)) reasons.add('duplicate:' + fact.concept);
    if (fact.standard !== 'US-GAAP' || fact.scope !== 'consolidated' || fact.attribution !== 'group'
      || row.dimensions.base !== '元' || fact.security !== undefined) reasons.add('basis_mismatch');
    if (fact.period !== method.period) reasons.add('period_mismatch');
    if (aligned.some(key => fact[key] !== first[key])) reasons.add('mixed_context');
    if (!fact.version || !visibleOn(fact.filed, input.as_of)
      || (input.observed_by && !visibleOn(fact.observed, input.observed_by))) reasons.add('unverified_or_not_visible');
    if (row.normalized === undefined) missing.add(fact.concept);
    lines.set(fact.concept, row);
  }
  if (first?.start && method.period === 'annual') {
    const days = convertUnit(Date.parse(first.end) - Date.parse(first.start), '毫秒', '天') + 1;
    if (![364, 365, 366, 371].includes(days)) reasons.add('nonstandard_fiscal_year');
  }
  for (const id of method.required) {
    if (!lines.has(id) || missing.has(id)) {
      missing.add(id);
      reasons.add('missing:' + id);
    }
  }
  return { first, lines, reasons: [...reasons], missing: [...missing] };
}

export function analyze(method: Method, input: Input) {
  const { calculate, aliases, ...spec } = method;
  const { as_of, observed_by, sector } = input;
  const context = { method: spec, as_of, observed_by, sector };
  if (!isIsoDay(as_of) || (observed_by !== undefined && !isIsoDay(observed_by))) throw new RangeError('截止日应为有效日期 YYYY-MM-DD');
  if (sector !== 'nonfinancial') return { ...context, status: 'not_applicable', reasons: ['requires_nonfinancial'] };
  const current = prepare(method, input, input.records);
  const prior = input.previous && prepare(method, input, input.previous);
  const reasons = [...current.reasons, ...(prior?.reasons.map(reason => 'previous:' + reason) ?? [])];
  const missing = [...current.missing, ...(prior?.missing.map(id => 'previous:' + id) ?? [])];
  if (prior && !reasons.length) {
    const a = current.first, b = prior.first;
    if (method.period !== 'annual' || convertUnit(Date.parse(a.start!) - Date.parse(b.end), '毫秒', '天') !== 1
      || a.issuer !== b.issuer || a.currency !== b.currency || a.source !== b.source || a.origin !== b.origin) {
      reasons.push('not_comparable_years');
    }
  }
  if (reasons.length) return { ...context, reasons, missing, status: 'not_computable' };
  const evidence = [...current.lines.values(), ...(prior?.lines.values() ?? [])];
  return {
    ...context, status: 'computed', reasons: ['verified_input_dimensions'], missing,
    currency: current.first.currency, base: '元', evidence, result: calculate(current.lines, prior?.lines),
  };
}
