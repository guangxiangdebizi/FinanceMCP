import { BUILTIN_FAILURE_REASONS, runBuiltinTool, type ToolRunner } from '../builtin.js';
import type { SourceProvider } from '../extension.js';
import { timestampTool } from './timestamp.js';

const RUNNERS: Readonly<Record<string, ToolRunner>> = {
  current_timestamp: args => timestampTool.run({ format: args.format ? String(args.format) : undefined }),
};

export const localProvider: SourceProvider = {
  id: 'local',
  label: 'FinanceMCP 本地计算',
  defaultPriority: 1010,
  credentials: [],
  failureReasons: BUILTIN_FAILURE_REASONS,
  builtin: true,
  tools: Object.keys(RUNNERS),
  supports: () => true,
  execute: request => runBuiltinTool(RUNNERS, request),
};
