import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { callOpen } from '../helpers/open-sources.mjs';

const cli = fileURLToPath(new URL('../../build/snapshotCli.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', windowsHide: true });
const fixture = {
  issuer: 'demo', period: 'instant', end: '2025-01-01', concept: 'assets', standard: 'US-GAAP',
  source: 'test', scope: 'consolidated', attribution: 'group', version: 'first', currency: 'USD',
  unit: '元', raw: '12.000', state: 'reported', ref: 'demo-line', filed: '2025-02-01', observed: '2025-02-03',
};

test('offline freeze is opt-in, exclusive and portable; verifies both the file and selected evidence', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'finance-snapshot-'));
  const input = join(folder, 'request.json'), file = join(folder, 'frozen.json');
  const later = { ...fixture, version: 'later', raw: '13', filed: '2025-02-05', observed: '2025-03-01' };
  const request = { records: [fixture, later, fixture], as_of: '2025-02-10', observed_by: '2025-02-11' };
  writeFileSync(input, JSON.stringify(request), { flag: 'wx' });
  const args = ['freeze', '--input', input, '--scope', 'desk-a', '--out', file];
  assert.notEqual(run(...args).status, 0);
  const output = run(...args, '--allow-retention');
  assert.equal(output.status, 0, output.stderr);
  assert.match(run(...args, '--allow-retention').stderr, /already exists/);
  const receipt = JSON.parse(output.stdout);
  const archive = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(archive.request.records, [fixture]);
  assert.equal(receipt.selected, 1);
  const verify = (path, scope, hash) => run('verify', '--input', path, '--scope', scope, '--sha256', hash);
  assert.match(verify(file, 'desk-b', receipt.sha256).stderr, /scope mismatch/);
  assert.match(verify(file, 'desk-a', 'wrong').stderr, /hash mismatch/);
  const checked = verify(file, 'desk-a', receipt.sha256);
  assert.equal(checked.status, 0, checked.stderr);
  assert.deepEqual(JSON.parse(checked.stdout), receipt);
  const result = await callOpen('fundamentals.snapshot', archive.request);
  assert.equal(result.rows[0].snapshot_id, receipt.snapshot_id);
  const changed = join(folder, 'changed.json');
  archive.request.records[0].raw = '13';
  const bytes = JSON.stringify(archive);
  writeFileSync(changed, bytes, { flag: 'wx' });
  assert.match(verify(changed, 'desk-a', createHash('sha256').update(bytes).digest('hex')).stderr, /快照不匹配/);
});

test('offline freeze rejects untyped input, undated evidence and unavailable origins', () => {
  const folder = mkdtempSync(join(tmpdir(), 'finance-snapshot-'));
  const { filed, ...undated } = fixture;
  for (const [i, change] of [
    { records: [undated] }, { records: [{ ...fixture, extra: 'excluded' }] },
    { coverage: [{ source: fixture.source, issues: ['access_expired'] }] },
    { records: [], coverage: [{ source: fixture.source, issues: ['reference_only'], ref: 'example' }] },
  ].entries()) {
    const input = join(folder, i + '.json');
    writeFileSync(input, JSON.stringify({ as_of: filed, records: [fixture], ...change }), { flag: 'wx' });
    const r = run('freeze', '--input', input, '--scope', 'test', '--allow-retention', '--out', input + '.archive');
    assert.notEqual(r.status, 0);
    assert.equal(r.stdout, '');
    assert.ok(!r.stderr.includes('demo-line'));
  }
});
