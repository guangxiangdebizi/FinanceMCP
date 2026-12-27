import { compareFacts, factCapabilities, normalizeFact, snapshot } from '../../financial/facts.js';
import { resolveListing } from '../../financial/identity.js';
import { STATEMENT_UNITS } from '../../utils/units.js';
import { columns, createOpenProvider, DATE_PROPERTY, type OpenEndpoint } from '../openCatalog.js';
import { ProviderError } from '../types.js';

const category = '财报事实核对';
const field = (description: string) => ({ type: 'string', description });
const issuer = field('稳定主体 ID，不用简称或当前代码代替');
const security = field('稳定证券/股类 ID，每股指标必填');
const listing = field('上市记录 ID');
const market = field('交易场所 ID');
const symbol = field('原始代码，精确匹配');
const asOf = DATE_PROPERTY('日终，包含当日');
const fact = {
  type: 'object', additionalProperties: false,
  description: '调用方提供的 ' + factCapabilities.schema + ' 事实。raw 必须是原始十进制字符串；非 reported 不传 raw。',
  properties: {
    issuer, security, concept: field('规范科目 ID，同名不同义请区分'), standard: field('会计准则'),
    period: { type: 'string', enum: factCapabilities.periods },
    start: DATE_PROPERTY('期间开始日，时点数不传'), end: DATE_PROPERTY('期末日'),
    scope: { type: 'string', enum: factCapabilities.scopes },
    attribution: { type: 'string', enum: factCapabilities.attributions, description: '整体、归母或不适用' },
    unit: { type: 'string', enum: STATEMENT_UNITS, description: '金额单位仅表示倍率，不执行外汇换算' },
    currency: field('金额/每股金额必填，例如 USD、CNY'),
    state: { type: 'string', enum: factCapabilities.states }, raw: field('如 12.3000'),
    version: field('双方约定的同一报告版本 ID，未知则省略'), filed: DATE_PROPERTY('可确认公开的日期'),
    observed: DATE_PROPERTY('系统实际采集日'), source: field('来源 ID'),
    origin: field('底层数据生产者 ID，转售同源时应相同'), ref: field('来源记录定位符'),
  },
  required: ['issuer', 'concept', 'standard', 'period', 'end', 'scope', 'attribution', 'unit', 'state', 'source', 'ref'],
};

function local(run: () => Awaited<ReturnType<OpenEndpoint['run']>>) {
  try {
    return run();
  } catch (error) {
    if (error instanceof RangeError) throw new ProviderError('invalid_input', error.message);
    throw error;
  }
}

const identify: OpenEndpoint = {
  name: 'resolve_listing', title: '按历史代码和日期匹配上市记录', category,
  summary: '只在传入的证券映射中匹配公司、证券、上市地。有效区间含首尾，歧义返回全部候选。',
  aliases: '代码复用 上市记录 证券映射 listing history',
  appliesTo: text => /上市记录|证券映射|代码复用|listing history|resolve_listing/i.test(text),
  properties: {
    symbol, market, as_of: asOf,
    mappings: { type: 'array', items: {
      type: 'object', additionalProperties: false,
      properties: { issuer, security, listing, market, symbol, from: DATE_PROPERTY('起始日'), through: DATE_PROPERTY('最后有效日') },
      required: ['issuer', 'security', 'listing', 'market', 'symbol', 'from'],
    } },
  },
  required: ['symbol', 'as_of', 'mappings'],
  async run(args) {
    return local(() => {
      const { status, candidates } = resolveListing(args.mappings, args.symbol, args.as_of, args.market);
      return {
        table: {
          title: '上市记录匹配 · ' + args.as_of,
          columns: columns(['status', '状态'], ['issuer', '主体'], ['security', '证券'], ['listing', '上市记录'],
            ['market', '交易场所'], ['symbol', '代码'], ['from', '起始日', 'date'], ['through', '最后有效日', 'date']),
          rows: candidates.length ? candidates.map(row => ({ status, ...row })) : [{ status }],
        },
        notes: ['只按提供的映射匹配；有歧义时不能自动选择主体。'],
      };
    });
  },
};

const reconstruct: OpenEndpoint = {
  name: 'snapshot', title: '财报事实快照与版本回放', category,
  summary: '只在传入的事实集中按公开日和可选采集日还原各源可见版本，保留同日冲突，不保存数据。',
  aliases: '财报快照 财务事实 重列回放 fact snapshot',
  appliesTo: text => /财报快照|财报事实|财务事实|重列回放|fact snapshot|fundamentals\.snapshot/i.test(text),
  properties: {
    as_of: asOf, observed_by: DATE_PROPERTY('可选：当时已采集的记录才可见'),
    records: { type: 'array', items: fact },
  },
  required: ['as_of', 'records'],
  async run(args) {
    return local(() => {
      const { rows, unknown } = snapshot(args.records, args.as_of, args.observed_by);
      return {
        table: {
          title: '财报事实 · 公开截至 ' + args.as_of + (args.observed_by ? ' · 采集截至 ' + args.observed_by : ''),
          columns: [
            ...columns(['status', '状态'], ['issuer', '主体'], ['concept', '科目'], ['end', '期末', 'date'],
              ['normalized', '基准值'], ['base', '基准单位'], ['currency', '币种'], ['filed', '披露日', 'date'],
              ['source', '来源'], ['version', '版本'], ['series', '事实序列'], ['record_id', '来源记录 ID'])
              .map(column => ({ ...column, requested: true as const })),
            { key: 'fact_id', label: '事实版本 ID', requested: true },
            { key: 'input', label: '原始事实', requested: true },
          ],
          rows: rows.length ? rows.map(row => ({
            status: row.conflict ? 'conflict' : row.fact.state, ...row.dimensions, normalized: row.normalized,
            filed: row.fact.filed, source: row.fact.source, version: row.fact.version,
            series: row.series, fact_id: row.factId, record_id: row.recordId, input: row.fact,
          })) : [{ status: 'uncovered' }],
        },
        notes: [
          '仅重建传入记录；无法证明连续历史覆盖。版本未知不生成事实版本 ID。同日冲突不择一。时间精度仅到日。',
          ...(unknown ? [unknown + ' 条记录缺可核实时间，未参与选择。'] : []),
        ],
      };
    });
  },
};

const reconcile: OpenEndpoint = {
  name: 'reconcile', title: '两份财报事实逐项对账', category,
  summary: '先核对主体、科目、报告期、归属、单位、币种与版本，再精确比较两条输入。不会向上游取数。',
  aliases: '跨源财报对账 财报核对 财务口径 reconcile',
  appliesTo: text => /对账|口径核对|财报核对|reconcile/i.test(text),
  properties: { left: fact, right: fact },
  required: ['left', 'right'],
  async run(args) {
    return local(() => {
      const left = normalizeFact(args.left), right = normalizeFact(args.right);
      const comparison = compareFacts(left, right);
      return {
        table: {
          title: '财报口径核对',
          columns: [
            ...columns(['status', '比较状态'], ['reason', '依据或缺口'], ['delta', '左减右（基准单位）'],
              ['left', '左侧基准值'], ['right', '右侧基准值'], ['base', '基准单位'], ['currency', '币种']),
            { key: 'inputs', label: '两侧事实与来源', requested: true },
          ],
          rows: [{ ...comparison, left: left.normalized, right: right.normalized,
            base: left.dimensions.base === right.dimensions.base ? left.dimensions.base : undefined,
            currency: left.fact.currency === right.fact.currency ? left.fact.currency : undefined,
            inputs: [left, right] }],
        },
        notes: ['按调用方声明的事实逐位比较，不设隐含容差。金额倍率不改变币种。相等不代表来源独立。'],
      };
    });
  },
};

export const fundamentalsProvider = createOpenProvider('fundamentals', '财报事实本地计算', [identify, reconstruct, reconcile]);
