import { compareFacts, normalizeFact } from '../../financial/facts.js';
import { fact, snapshotSchema } from '../../financial/schema.js';
import { audit } from '../../financial/audit.js';
import { ADDITIVE_FLOWS, FILING_KINDS, SELECTIONS } from '../../financial/statementEditions.js';
import { replay } from '../../financial/replay.js';
import { analyze, methods, sectors } from '../../financial/methods.js';
import { resolveListing } from '../../financial/identity.js';
import { columns, createOpenProvider, DATE_PROPERTY, type OpenEndpoint } from '../openCatalog.js';
import { ProviderError } from '../types.js';

const category = '财报事实核对';
const field = (description: string) => ({ type: 'string', description });
const { issuer, security } = fact.properties;
const listing = field('上市记录 ID');
const market = field('交易场所 ID');
const symbol = field('原始代码，精确匹配');
const asOf = DATE_PROPERTY('日终，包含当日');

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
  properties: snapshotSchema.properties,
  required: snapshotSchema.required,
  async run(args) {
    return local(() => {
      const { rows, unknown, id, manifest } = replay({
        records: args.records, as_of: args.as_of, observed_by: args.observed_by,
        coverage: args.coverage, expected_snapshot_id: args.expected_snapshot_id,
      });
      const metadata = { snapshot_id: id, coverage: manifest };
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
            { key: 'snapshot_id', label: '快照校验值', requested: true },
            { key: 'coverage', label: '输入范围与重放条件', requested: true },
          ],
          rows: rows.length ? rows.map(row => ({
            status: row.conflict ? 'conflict' : row.fact.state, ...row.dimensions, normalized: row.normalized,
            filed: row.fact.filed, source: row.fact.source, version: row.fact.version,
            series: row.series, fact_id: row.factId, record_id: row.recordId, input: row.fact, ...metadata,
          })) : [{ status: 'uncovered', ...metadata }],
        },
        notes: [
          '仅重建传入记录；无法证明连续历史覆盖。版本未知不生成事实版本 ID。同日冲突不择一。时间精度仅到日。',
          ...(manifest.sources.some(s => s.issues.length || s.inRange === false)
            ? ['来源声明存在缺口或超出日期范围。可见记录不证明这是当时的完整版本。'] : []),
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

const feed = {
  type: 'object', required: ['source', 'records'], additionalProperties: false,
  properties: {
    source: field('来源 ID，须与本侧记录一致'),
    partial_page: { type: 'boolean', description: '有未取完的分页时设为 true' },
    latest_only: { type: 'boolean', description: '来源只覆盖最新版；不能用于按时点选版' },
    records: { type: 'array', minItems: 0, items: {
      ...fact, properties: { ...fact.properties,
        filing_kind: { type: 'string', enum: FILING_KINDS, description: '仅 as_of 选版时必填：正式、更正、后续比较数、预告或快报。' },
        rounding_step: field('可选，原单位的就近舍入步长，如 1、0.01、1000。默认精确') },
    } },
  },
};

const checkStatement: OpenEndpoint = {
  name: 'audit', title: '财报跨源批量对账与资产负债勾稽', category,
  summary: '按预先指定的主体、报告期和科目统计可比、缺失、重复及差额。仅使用传入记录，舍入区间重叠不等于精确相等。',
  aliases: '批量对账 资产负债勾稽 缺列 舍入 财报质量 statement audit balance sheet reconciliation',
  appliesTo: text => /批量对账|资产负债勾稽|财报质量|statement audit|fundamentals\.audit/i.test(text),
  properties: {
    issuer, period: fact.properties.period, start: fact.properties.start, end: fact.properties.end,
    as_of: DATE_PROPERTY('可选，按披露日从两侧各自选择整版，含当日；需要 filing_kind、filed 和 version'),
    selection: { type: 'string', enum: SELECTIONS, description: '配合 as_of 选首份正式报表或最近披露版（默认），排除预告、快报。' },
    calendar_quarter: { type: 'boolean', description: '可选，先按 as_of 选本期及上季累计版，再分别推算单季；仅适用于自然年 ' + ADDITIVE_FLOWS.join('、') },
    concepts: { type: 'array', items: field('预期科目 ID，不重复') },
    balance_sheet: { type: 'boolean', description: 'instant 时自动核对 assets = liabilities + equity，使用全部权益' },
    left: feed, right: feed,
  },
  required: ['issuer', 'period', 'end', 'concepts', 'left', 'right'],
  async run(args) {
    return local(() => {
      const rows = audit({
        issuer: args.issuer, period: args.period, start: args.start, end: args.end,
        concepts: args.concepts, balance_sheet: args.balance_sheet, left: args.left, right: args.right,
        as_of: args.as_of, selection: args.selection, calendar_quarter: args.calendar_quarter,
      });
      return {
        table: {
          title: '单期财报核对 · ' + args.end,
          columns: columns(['concept', '科目'], ['status', '比较状态'], ['delta', '左减右（基准单位）'],
            ['tolerance', '最大舍入差'], ['reason', '依据或缺口'], ['distinct_origins_declared', '声明不同底源'],
            ['coverage', '分母与来源诊断'], ['left', '左侧证据'], ['right', '右侧证据'], ['quarter', '单季推算与前期输入'])
            .map(column => ({ ...column, requested: true })),
          rows,
        },
        notes: ['仅核对所给记录。缺页时结论只覆盖已提供的科目。舍入按明示步长的半步闭区间；未核验来源独立性。',
          ...(args.as_of ? ['按公开日回溯所给版本，不保证历史完整。预告、快报不参与；有缺页或仅最新版时不选。'] : []),
          ...(args.calendar_quarter ? ['对账状态和分母针对输入累计数；单季为各侧单独推算，需另核会计政策和合并范围是否连续。'] : [])],
      };
    });
  },
};

const analyses = methods.map((method): OpenEndpoint => {
  const records = {
    type: 'array', items: fact, minItems: 0,
    description: [
      '同一主体、版本、币种和来源的 US-GAAP 合并报表；scope=consolidated，attribution=group，period=' + method.period,
      '必需科目：' + method.required.join(', '),
      ...(method.optional.length ? ['可选科目（按现金流量表带符号）：' + method.optional.join(', ')] : []),
    ].join('。'),
  };
  const aliases = [...method.aliases, method.id, method.title];
  return {
    name: method.id, title: method.title, category, aliases: method.aliases.join(' '),
    summary: method.definition + ' 仅使用传入的非金融企业记录，不联网。',
    appliesTo: text => aliases.some(term => text.toLowerCase().includes(term.toLowerCase())),
    properties: {
      records, sector: { type: 'string', enum: sectors },
      method_version: { type: 'string', enum: [method.version], description: method.example },
      as_of: asOf, observed_by: DATE_PROPERTY('可选：采集截至日，包含当日'),
      ...(method.period === 'annual' && { previous: { ...records, description: '可选，上一个连续财年，与 records 同口径。' } }),
    },
    required: ['sector', 'as_of', 'records'],
    async run(args) {
      return local(() => ({
        table: {
          title: method.title + ' · ' + method.version,
          columns: columns(['status', '适用性'], ['result', '计算结果'], ['currency', '币种'], ['base', '金额基准单位'],
            ['reasons', '选择或排除依据'], ['missing', '缺失科目'], ['as_of', '公开截至日'], ['observed_by', '采集截至日'],
            ['sector', '行业类型'], ['method', '方法与依据'], ['evidence', '输入证据'])
            .map(column => ({ ...column, requested: true })),
          rows: [analyze(method, { records: args.records, previous: args.previous, as_of: args.as_of,
            observed_by: args.observed_by, sector: args.sector })],
        },
        notes: ['单期须提供一个可见版本，不自动选最新版。金额以币种基本单位精确计算，倍数保留六位小数。'],
      }));
    },
  };
});

export const fundamentalsProvider = createOpenProvider('fundamentals', '财报事实本地计算', [
  identify, reconstruct, reconcile, checkStatement, ...analyses,
]);
