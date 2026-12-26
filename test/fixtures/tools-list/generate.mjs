/**
 * Regenerates the tools/list snapshot from a given build directory:
 *   node test/fixtures/tools-list/generate.mjs <build-dir> <commit>
 * It keeps an unintended change of a schema or description from going unnoticed.
 * Regenerate it, with FINANCE_TOOL_PROFILE=core, only when a change is intended,
 * and say in the commit which scenarios changed and why. <commit> is the one the
 * change was made on.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { scenarios, toolListJson } from './scenarios.mjs';

const [buildDir, commit] = process.argv.slice(2);
if (!buildDir || !commit) throw new Error('usage: generate.mjs <build-dir> <commit>');

const load = file => import(pathToFileURL(resolve(buildDir, file)).href);
const modules = { config: await load('config.js'), dispatch: await load('dispatch.js') };
const payloadDir = fileURLToPath(new URL('./payloads/', import.meta.url));
rmSync(payloadDir, { recursive: true, force: true });
mkdirSync(payloadDir, { recursive: true });

const index = {};
for (const scenario of scenarios()) {
  const json = await toolListJson(scenario, modules);
  const id = createHash('sha256').update(json).digest('hex').slice(0, 16);
  writeFileSync(`${payloadDir}${id}.json`, json);
  index[scenario.name] = id;
}
writeFileSync(
  fileURLToPath(new URL('./index.json', import.meta.url)),
  `${JSON.stringify({ commit, scenarios: index }, null, 2)}\n`,
);
console.log(`${Object.keys(index).length} scenarios, ${new Set(Object.values(index)).size} distinct lists`);
