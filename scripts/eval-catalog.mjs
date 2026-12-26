/** Offline retrieval replay. Local snapshots and labels stay on the maintainer's machine. */
import { readFileSync } from 'node:fs';
import { executeCatalogTool } from '../build/providers/catalogTools.js';
import { GildataCatalog } from '../build/providers/gildata/catalog.js';
import { listProviders } from '../build/providers/registry.js';
import { catalogTools, context, searchCases } from '../test/helpers/gildata.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const [snapshotPath, casesPath] = process.argv.slice(2);
const input = snapshotPath ? read(snapshotPath) : catalogTools;
const tools = input.result?.tools ?? input.tools ?? input;
const cases = casesPath ? read(casesPath) : searchCases;
if (!Array.isArray(tools) || !tools.some(tool => tool.annotations?.readOnlyHint === true)) {
  throw Error('Expected a tools/list snapshot with read-only entries');
}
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
