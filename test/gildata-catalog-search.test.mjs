import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import test from 'node:test';

import { createGildataProvider } from '../build/providers/gildata/index.js';
import { catalogTools, context, searchCases, startUpstream } from './helpers/gildata.mjs';

test('Chinese questions find the right interface in the top five at least 90% of the time', async t => {
  const { endpoint } = await startUpstream(t, () => ({ result: { tools: catalogTools } }));
  const { catalog } = createGildataProvider({ endpoint });
  assert(searchCases.length >= 20);

  const rows = [];
  for (const { query, expected } of searchCases) {
    const names = (await catalog.search(query, { limit: 5 }, context())).map(entry => entry.name);
    rows.push({ query, expected, rank: names.indexOf(expected) + 1, first: names[0] ?? '-' });
  }
  const hits = rows.filter(row => row.rank > 0).length;
  const first = rows.filter(row => row.rank === 1).length;

  // UPDATE_SEARCH_REPORT=1 refreshes the committed result table.
  if (process.env.UPDATE_SEARCH_REPORT === '1') {
    writeFileSync(new URL('../docs/gildata-catalog-search.md', import.meta.url), [
      '# 目录搜索测试结果',
      '',
      `由 \`test/gildata-catalog-search.test.mjs\` 生成。目录共 ${catalogTools.length} 个接口：14 个取自真实 \`tools/list\`，1 个（AShareLiveQuote）名称取自真实响应、说明为自拟，其余为自拟的干扰项。它不是真实的 608 个接口，真实目录上的命中率需要联调时再测。`,
      '',
      `- 前 5 命中：${hits}/${rows.length}（${(hits / rows.length * 100).toFixed(1)}%）`,
      `- 第 1 命中：${first}/${rows.length}（${(first / rows.length * 100).toFixed(1)}%）`,
      '',
      '| 问题 | 目标接口 | 名次 | 第一名 |',
      '|---|---|---|---|',
      ...rows.map(row => `| ${row.query} | ${row.expected} | ${row.rank || '未进前 5'} | ${row.first} |`),
      '',
    ].join('\n'));
  }
  assert(hits / rows.length >= 0.9, JSON.stringify(rows.filter(row => row.rank === 0), null, 2));
});
