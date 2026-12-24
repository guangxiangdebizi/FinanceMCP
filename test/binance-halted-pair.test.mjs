import assert from 'node:assert/strict';
import test from 'node:test';

import { klineNotice } from '../build/providers/binance/klines.js';

const day = iso => Date.parse(`${iso}T00:00:00Z`);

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
  const { text } = await withStatus('BREAK', () => klineNotice('NANOUSDT', [[day('2022-01-24')]], day('2025-01-01')));
  assert.match(text, /NANOUSDT 在 Binance 已停止交易，最后一根K线是 2022-01-24/);
});

test('an empty range says so instead of showing an empty table', async () => {
  const halted = await withStatus('BREAK', () => klineNotice('NANOUSDT', [], day('2025-01-01')));
  assert.match(halted.text, /已停止交易/);
  const trading = await withStatus('TRADING', () => klineNotice('BTCUSDT', [], day('2016-01-01')));
  assert.match(trading.text, /未找到相关数据/);
});

test('candles that reach the requested end need no status request', async () => {
  const { text, requests } = await withStatus('TRADING', () => klineNotice('BTCUSDT', [[day('2025-01-01')]], day('2025-01-01')));
  assert.equal(text, '');
  assert.deepEqual(requests, []);
});
