import { matchesConditions, type Capability, type SourceProvider } from '../extension.js';
import { COMPANY_QUERIES, getQverisToolPlan, runQverisForExistingTool } from './adapter.js';
import { REQUEST_REJECTED } from './client.js';
import { QVERIS_CREDENTIAL, withQverisKey } from './config.js';

const capabilities: Capability[] = [
  { tool: 'company_performance', when: { data_type: Object.keys(COMPANY_QUERIES) } },
  { tool: 'stock_data', when: { indicators: [undefined] } },
];

export const qverisProvider: SourceProvider = {
  id: 'qveris',
  label: 'Qveris',
  defaultPriority: 30,
  credentials: [QVERIS_CREDENTIAL],
  failureReasons: { quota: 'credits 不足', [REQUEST_REJECTED]: '候选接口不可用' },
  // v4 在路由行里列出“接口未覆盖”，保持不变。
  reportsUnsupported: true,
  /** 与 getQverisToolPlan 的覆盖范围一致。 */
  tools: [
    'finance_news',
    'stock_data',
    'stock_data_minutes',
    'index_data',
    'macro_econ',
    'company_performance',
    'company_performance_hk',
    'company_performance_us',
    'csi_index_constituents',
    'hot_news_7x24',
  ],
  capabilities,
  supports(request) {
    const rules = capabilities.filter(row => row.tool === request.tool);
    return (!rules.length || rules.some(row => matchesConditions(row, request)))
      && Boolean(getQverisToolPlan(request.tool, request.args));
  },
  async execute({ tool, args }, ctx) {
    return { kind: 'text', text: await withQverisKey(ctx, () => runQverisForExistingTool(tool, args)) };
  },
};
