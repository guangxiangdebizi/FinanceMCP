import { BUILTIN_FAILURE_REASONS, runBuiltinTool, type ToolRunner } from '../builtin.js';
import type { SourceProvider } from '../extension.js';
import { financeNews } from './financeNews.js';

const RUNNERS: Readonly<Record<string, ToolRunner>> = {
  finance_news: args => financeNews.run({ query: String(args.query ?? '') }),
};

export const webProvider: SourceProvider = {
  id: 'web',
  label: '公开新闻源',
  defaultPriority: 1000,
  credentials: [],
  failureReasons: BUILTIN_FAILURE_REASONS,
  builtin: true,
  tools: Object.keys(RUNNERS),
  supports: () => true,
  execute: request => runBuiltinTool(RUNNERS, request),
};
