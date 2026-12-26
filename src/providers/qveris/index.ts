import type { SourceProvider } from '../extension.js';
import { qverisRoutes, runQverisForExistingTool } from './adapter.js';
import { REQUEST_REJECTED } from './client.js';
import { QVERIS_CREDENTIAL, withQverisKey } from './config.js';

export const qverisProvider: SourceProvider = {
  id: 'qveris',
  label: 'Qveris',
  defaultPriority: 30,
  credentials: [QVERIS_CREDENTIAL],
  failureReasons: { quota: 'credits 不足', [REQUEST_REJECTED]: '候选接口不可用' },
  // v4 在路由行里列出“接口未覆盖”，保持不变。
  reportsUnsupported: true,
  ...qverisRoutes,
  async execute({ tool, args }, ctx) {
    return { kind: 'text', text: await withQverisKey(ctx, () => runQverisForExistingTool(tool, args)) };
  },
};
