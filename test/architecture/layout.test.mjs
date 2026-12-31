import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const skipped = new Set(['node_modules', 'build', '.git']);
const walk = folder => readdirSync(join(root, folder), { withFileTypes: true }).flatMap(entry => {
  if (skipped.has(entry.name)) return [];
  const path = join(folder, entry.name);
  return entry.isDirectory() ? walk(path) : [path.split(sep).join('/')];
});
const files = walk('.');
const text = file => readFileSync(join(root, file), 'utf8');

test('npm test reaches every test file', () => {
  const tests = files.filter(file => /\.test\.\w+$/.test(file));
  assert.ok(tests.length > 50);
  assert.deepEqual(tests.filter(file => !/^test\/[^/]+\/[^/]+\.test\.mjs$/.test(file)), []);
  assert.match(JSON.parse(text('package.json')).scripts.test, / test\/\*\/\*\.test\.mjs$/);
});

test('production code and the npm package leave test material out', () => {
  const importing = files.filter(file => /^(src|scripts)\//.test(file) && /['"`][^'"`\n]*\.\.\/test\//.test(text(file)));
  assert.deepEqual(importing, []);
  const published = JSON.parse(text('package.json')).files;
  assert.deepEqual(published.filter(path => path.startsWith('test') || !existsSync(join(root, path)) && path !== 'build'), []);
});

test('relative links between documents point at existing files', () => {
  const broken = files.filter(file => file.endsWith('.md')).flatMap(file => (
    [...text(file).matchAll(/\]\((?!\w+:|#)([^)\s#]+)/g)]
      .map(([, target]) => relative(root, resolve(root, dirname(file), decodeURIComponent(target))))
      .filter(target => !existsSync(join(root, target)))
      .map(target => `${file} -> ${target}`)
  ));
  assert.deepEqual(broken, []);
});
