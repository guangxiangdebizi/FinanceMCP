import assert from 'node:assert/strict';
import test from 'node:test';

import { haltNotice } from '../../build/providers/binance/klines.js';

const day = iso => iso.replaceAll('-', '');

async function withStatus(status, run) {
  const realFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async url => {
    requests.push(String(url));
    return new Response(JSON.stringify({ symbols: [{ status }] }));
  };
  try {
    return { text: await run(), requests };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test('old candles of a halted pair come with their last date', async () => {
  const { text } = await withStatus('BREAK', () => haltNotice('NANOUSDT', day('2022-01-24'), day('2025-01-01')));
  assert.match(text, /NANOUSDT 在 Binance 已停止交易，最后一根K线是 2022-01-24/);
});

test('an empty range says so instead of showing an empty table', async () => {
  const halted = await withStatus('BREAK', () => haltNotice('NANOUSDT', undefined, day('2025-01-01')));
  assert.match(halted.text, /已停止交易/);
  const trading = await withStatus('TRADING', () => haltNotice('BTCUSDT', undefined, day('2016-01-01')));
  assert.match(trading.text, /没有 BTCUSDT 的K线/);
});

test('candles that reach the requested end need no status request', async () => {
  const { text, requests } = await withStatus('TRADING', () => haltNotice('BTCUSDT', day('2025-01-01'), day('2025-01-01')));
  assert.equal(text, '');
  assert.deepEqual(requests, []);
});
