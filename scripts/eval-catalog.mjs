/** Offline retrieval replay. Local snapshots and labels stay on the maintainer's machine. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { measureEnums } from '../test/helpers/enum-matrix.mjs';
import { catalogTools, context, searchCases } from '../test/helpers/gildata.mjs';

const read = path => {
  try { return JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8')); }
  catch { throw Error('Unreadable catalog or labels JSON'); }
};
const args = process.argv.slice(2);
const target = args[0] === '--build' ? args.splice(0, 2)[1] : undefined;
if (![0, 2].includes(args.length) || (process.argv[2] === '--build' && !target)) {
  throw Error('Expected [--build BUILT_CHECKOUT] [SNAPSHOT LABELS]');
}
const [snapshotPath, casesPath] = args;
for (const name of ['TUSHARE_TOKEN', 'QVERIS_API_KEY', 'GILDATA_TOKEN', 'TWINGLY_API_KEY', 'FINANCE_DISABLED', 'FINANCE_SOURCE_PRIORITY']) {
  delete process.env[name];
}
globalThis.fetch = async () => { throw Error('No network in offline evaluation'); };
const root = target ? pathToFileURL(resolve(target) + '/') : new URL('../build/', import.meta.url);
const load = name => import(new URL(name + '.js', root));
const { executeCatalogTool, TOOL_PROFILES } = await load('providers/catalogTools');
const { GildataCatalog } = await load('providers/gildata/catalog');
const { listProviders } = await load('providers/registry');
if (target) {
  const api = { ...await load('config'), ...await load('dispatch'), ...await load('providers/credentials') };
  for (const profile of TOOL_PROFILES) {
    const { failures, advertised, catalogMax } = await measureEnums(api, profile);
    console.log(JSON.stringify({ profile, unsupported: failures.length, advertised, catalogMax }));
  }
}
const input = snapshotPath ? read(snapshotPath) : catalogTools;
const tools = input.result?.tools ?? input.tools ?? input;
const labels = casesPath === '-' && snapshotPath === '-' ? input.labels : casesPath ? read(casesPath) : searchCases;
if (!Array.isArray(labels) || !labels.length) throw Error('Expected a nonempty labels array');
if (!Array.isArray(tools) || !tools.some(tool => tool.annotations?.readOnlyHint === true)) {
  throw Error('Expected a tools/list snapshot with read-only entries');
}
const available = new Set(tools.filter(t => t.annotations?.readOnlyHint === true).map(t => t.name));
const cases = labels.map((label, i) => {
  const [query, expected] = Array.isArray(label) ? label : [label?.query, label?.expected];
  const names = typeof expected === 'string' ? expected.split('|') : expected;
  if (typeof query !== 'string' || !query.trim() || !Array.isArray(names) || names.some(name => !available.has(name))) {
    throw Error('Invalid label or unavailable target at index ' + i);
  }
  return { query, expected: names };
});
const providers = listProviders();
const open = providers.filter(p => p.catalog && !p.credentials.length);
const keyed = {
  ...providers.find(p => p.id === 'gildata'),
  catalog: new GildataCatalog({ listTools: async () => tools }),
};

async function measure(scope, sources, questions) {
  let first = 0, top5 = 0, answerable = 0, misleading = 0;
  for (const { query, expected } of questions) {
    const targets = [expected].flat();
    if (!query || targets.some(name => typeof name !== 'string' || !name)) throw Error('Invalid query or expected label');
    let names = [];
    try {
      const { result } = await executeCatalogTool({ tool: 'data_api_search', args: { query, limit: 5 } }, sources, () => context());
      names = result.tables[0].rows.map(row => row.name);
    } catch (error) {
      if (error.kind !== 'empty') throw error;
    }
    if (!targets.length) {
      // Conservative: even a labelled weak suggestion counts as a returned candidate.
      if (names.length) misleading++;
      continue;
    }
    answerable++;
    if (targets.includes(names[0])) first++;
    if (names.some(name => targets.includes(name))) top5++;
  }
  console.log(JSON.stringify({ scope, answerable, first, top5, unanswerable: questions.length - answerable, misleading }));
}

await measure('public', open, read(new URL('../test/fixtures/open-sources/search-cases.json', import.meta.url)));
await measure('keyed', [keyed], cases);
await measure('mixed', [keyed, ...open], cases);
