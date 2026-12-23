import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { listProviders } from '../build/providers/registry.js';
import { toolList } from '../build/tools/index.js';

const root = fileURLToPath(new URL('../src/', import.meta.url));
const files = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
  .map(entry => relative(root, join(entry.parentPath ?? entry.path, entry.name)).split(sep).join('/'));
const source = file => readFileSync(join(root, file), 'utf8');

/** Relative imports, including type-only, re-exported and dynamic ones, as paths under src/. */
const imports = new Map(files.map(file => [file, ts.preProcessFile(source(file), true, true).importedFiles
  .map(item => item.fileName)
  .filter(name => name.startsWith('.'))
  .map(name => relative(root, resolve(root, dirname(file), name)).split(sep).join('/').replace(/\.js$/, '.ts'))]));

const providerDirectories = readdirSync(join(root, 'providers'), { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name);
const ownerOf = file => /^providers\/([^/]+)\//.exec(file)?.[1];

test('every provider directory is registered under its own name, and only once', () => {
  assert.deepEqual(listProviders().map(provider => provider.id).sort(), [...providerDirectories].sort());
  for (const id of providerDirectories) {
    assert.ok(existsSync(join(root, 'providers', id, 'index.ts')), `providers/${id}/index.ts is missing`);
  }
});

test('providers only back tools that exist, and every tool has a provider', () => {
  const known = new Set(toolList.map(tool => tool.name));
  const backed = new Set(listProviders().flatMap(provider => provider.tools));
  assert.deepEqual([...backed].filter(name => !known.has(name)), []);
  assert.deepEqual([...known].filter(name => !backed.has(name)), []);
});

test('providers never import each other or the layers above them', () => {
  const above = /^(providers\/(registry|settings)|config|dispatch|toolAvailability|http\w*|mcpServer|index|utils\/dataSourceRouter|tools\/[^/]+)\.ts$/;
  const allowedDefinitionFiles = new Set(['tools/newsItem.ts']);
  const violations = [];
  for (const file of files.filter(ownerOf)) {
    for (const target of imports.get(file)) {
      const crossesProvider = ownerOf(target) && ownerOf(target) !== ownerOf(file);
      const reachesUp = above.test(target) && !allowedDefinitionFiles.has(target);
      if (crossesProvider || reachesUp) violations.push(`${file} -> ${target}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('providers never read process.env', () => {
  const contract = 'providers/types.ts'; // states this rule in a comment
  assert.deepEqual(files.filter(file => (
    file.startsWith('providers/') && file !== contract && /process\s*\.\s*env/.test(source(file))
  )), []);
});

test('no source file outside providers and tools names a concrete data source', () => {
  // The cache gateway is a separate product; tushareUnits.ts is a v4 import path.
  const exempt = file => /^(providers|tools|gateway)\//.test(file)
    || /^cache\w+\.ts$/.test(file)
    || file === 'utils/tushareUnits.ts';
  const genericWords = new Set(['web', 'local']);
  const patterns = listProviders().flatMap(provider => [
    genericWords.has(provider.id)
      ? new RegExp(`(['"\`])${provider.id}\\1`)
      : new RegExp(provider.id, 'i'),
    ...[
      provider.label,
      ...provider.credentials.flatMap(spec => [spec.field, spec.env, spec.header]),
      ...Object.values(provider.credentialAliases ?? {})
        .flatMap(alias => [...(alias.headers ?? []), ...(alias.query ?? [])]),
    ].map(text => new RegExp(text.replace(/[^\w\u4e00-\u9fff-]/g, '\\$&'), 'i')),
  ]);
  const checked = files.filter(file => !exempt(file));
  for (const required of [
    'config.ts', 'dispatch.ts', 'httpCredentials.ts', 'httpServer.ts', 'toolAvailability.ts',
    'utils/dataSourceRouter.ts', 'render/index.ts',
  ]) assert.ok(checked.includes(required), `${required} must be covered by this rule`);

  const violations = checked.flatMap(file => patterns
    .filter(pattern => pattern.test(source(file)))
    .map(pattern => `${file} matches ${pattern}`));
  assert.deepEqual(violations, []);
});

test('the source tree has no circular imports', () => {
  const state = new Map();
  const cycles = [];
  const visit = (file, path) => {
    if (state.get(file) === 'done') return;
    if (state.get(file) === 'active') {
      cycles.push([...path.slice(path.indexOf(file)), file].join(' -> '));
      return;
    }
    state.set(file, 'active');
    for (const target of imports.get(file) ?? []) visit(target, [...path, file]);
    state.set(file, 'done');
  };
  files.forEach(file => visit(file, []));
  assert.deepEqual(cycles, []);
  assert.deepEqual([...imports.values()].flat().filter(target => !files.includes(target)), []);
});

test('new code converts units only through utils/units.ts', () => {
  // Existing files with bare factors. This list may only get shorter.
  const legacy = new Set([
    'providers/gildata/normalize.ts',
    'providers/tushare/tools/fundData.ts',
    'providers/tushare/tools/indexData.ts',
    'providers/tushare/tools/marginTrade.ts',
    'providers/tushare/tools/moneyFlow.ts',
    'tools/companyPerformanceDetail/auditFormatters.ts',
    'tools/companyPerformanceDetail/balanceFormatters.ts',
    'tools/companyPerformanceDetail/businessFormatters.ts',
    'tools/companyPerformanceDetail/cashflowFormatters.ts',
    'tools/companyPerformanceDetail/forecastExpressFormatters.ts',
    'tools/companyPerformanceDetail/holderFormatters.ts',
    'tools/companyPerformanceDetail/incomeFormatters.ts',
    'tools/companyPerformanceDetail/pledgeFormatters.ts',
    'tools/companyPerformanceDetail/repurchaseFormatters.ts',
    'tools/companyPerformanceDetail/shareFloatFormatters.ts',
    'tools/companyPerformanceDetail/top10HoldersFormatters.ts',
    'tools/companyPerformanceDetail_hk/hkBalanceFormatters.ts',
    'tools/companyPerformanceDetail_hk/hkCashflowFormatters.ts',
    'tools/companyPerformanceDetail_hk/hkIncomeFormatters.ts',
    'tools/companyPerformanceDetail_us/usBalanceFormatters.ts',
    'tools/companyPerformanceDetail_us/usCashflowFormatters.ts',
    'tools/companyPerformanceDetail_us/usIncomeFormatters.ts',
    'tools/companyPerformanceDetail_us/usIndicatorFormatters.ts',
  ]);
  const factor = /[*/]\s*(?:1e[468]|10000|10_000|1000000|1_000_000|100000000|100_000_000)\b/;
  const found = files.filter(file => !file.startsWith('gateway/') && file !== 'utils/units.ts' && factor.test(source(file)));
  assert.deepEqual(found.filter(file => !legacy.has(file)), []);
  assert.deepEqual([...legacy].filter(file => !found.includes(file)), [], 'remove cleaned-up files from the list');
});
