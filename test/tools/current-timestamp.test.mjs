import assert from 'node:assert/strict';
import test from 'node:test';

import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { freezeDate } from '../helpers/open-sources.mjs';

test('the clock shows Beijing time, and Unix time is not shifted with it', async t => {
  freezeDate(t, '2026-12-26T20:30:05Z');
  const now = async format => /^时间: (.+)$/m.exec((await runWithRequestContext({}, () => dispatchTool('current_timestamp', { format }))).content[0].text)[1];
  assert.equal(await now('datetime'), '2026-12-27 04:30:05');
  assert.equal(await now('date'), '2026-12-27');
  assert.equal(await now('timestamp'), String(Date.parse('2026-12-26T20:30:05Z') / 1000));
});
