import assert from 'node:assert/strict';
import test from 'node:test';
import { createCompiler } from '../build/factors/registry.js';
import { memberAt } from '../build/factors/evaluate.js';
import { measure } from '../build/factors/performance.js';
import { useStore } from '../build/quotes/store.js';
import { factorsProvider } from '../build/providers/factors/index.js';
import { historyFor } from '../build/providers/factors/membership.js';
import { adjustedPrices, loadPanel, valuesOf } from '../build/providers/factors/universe.js';

const sessions = ['2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-08'];
const days = sessions.map(d => d.replaceAll('-', ''));
const codes = Array.from({ length: 11 }, (_, i) => 'S' + i);
const snapshot = (published_on, effective_on, start) => ({
  published_on, effective_on,
  members: codes.slice(start, start + 10).map((code, i) => ({ code, industry: i < 5 ? 'A' : 'B', weight: 0.1 })),
});
const initial = snapshot('2024-01-01', sessions[0], 0);
const change = snapshot(sessions[0], sessions[2], 1);
const rolling = { market: 'us', universe_mode: 'rolling', trading_dates: sessions, membership: [initial, change] };
const range = { start: days[0], end: days.at(-1) };
const prepare = args => historyFor(args, range.start, range.end);
const query = { ...rolling, factor: 'value:close', start_date: sessions[0], end_date: sessions.at(-1), horizons: [1] };

function fixture(options = {}) {
  return {
    async panel(requests) {
      const bars = requests.map(({ code }) => {
        if (code === options.missing) return undefined;
        const times = days.filter(date => date !== options.halt?.[code]);
        const close = Float64Array.from(times, () => 1 + codes.indexOf(code));
        const open = Float64Array.from(times, date => code === 'S0' && date >= days[2] ? 110 : 100);
        return { code, times, fields: { close, open, amount: close }, notes: [] };
      });
      return { bars, source: 'independent fixture' };
    },
    async universe() { assert.fail('must not ask for a provider list'); },
    async groups() { assert.fail('must not consult contemporaneous industry labels'); },
  };
}

const run = (args, quotes = fixture()) => factorsProvider.catalog.call('factors.evaluate', args, { quotes });

async function evaluate(args, formulas, quotes = fixture()) {
  const { membership, codes } = prepare(args);
  const nodes = formulas.map(formula => createCompiler().formula(formula)[0].node);
  const panel = await loadPanel(quotes, { market: args.market, codes }, nodes, { ...range, membership });
  const values = await valuesOf(nodes, panel);
  return { panel, values };
}

test('visible histories respect publication, effective date, corrections and unknown coverage', () => {
  const late = { ...initial, published_on: sessions[0] };
  const revised = { ...change, published_on: sessions[2], members: change.members.map(member => ({ ...member, weight: 0.09 })) };
  const obsolete = { ...initial, published_on: sessions[3] };
  const { membership } = prepare({ ...rolling, membership: [revised, obsolete, late, change] });
  assert.deepEqual(membership.byDate, [-1, 0, 1, 2, 2]);
  assert.deepEqual(days.map((_, index) => memberAt(membership, 10, index)?.weight), [undefined, undefined, 0.1, 0.09, 0.09]);
  const future = snapshot(sessions.at(-1), sessions[0], 0);
  future.members[0].code = 'FUTURE';
  assert.deepEqual(prepare({ ...rolling, membership: [...rolling.membership, future] }), prepare(rolling));
});

test('expiry is inclusive, never resurrects a superseded list, and does not mask an exit price', async () => {
  const short = { ...change, valid_through: sessions[2] };
  const resume = { ...initial, published_on: sessions[3], effective_on: sessions[4] };
  const args = { ...query, membership: [initial, short, resume] };
  assert.deepEqual(prepare(args).membership.byDate, [0, 0, 1, -1, 2]);
  const { panel, values: [rank] } = await evaluate(args, ['rank(close)']);
  assert.equal(rank[1][2], 0.1);
  assert.ok(rank.every(row => Number.isNaN(row[3])));
  assert.equal(adjustedPrices('open', panel)[0][3], 110);
  const result = await run(args);
  assert.equal(result.tables[0].rows[0].signals, 40);
  assert.match(result.notes.join(' '), /合计 1 个检验交易日名单未知/);
  assert.match(result.notes.join(' '), /20240104、20240108/);
  await assert.rejects(run({ ...args, start_date: sessions[3], membership: [initial, short] }), /没有已公布且有效/);
  await assert.rejects(run({ ...args, membership: [{ ...short, valid_through: sessions[0] }] }), /valid_through/);
});

test('rolling membership precedes nested ranks and industry transforms without suppressing pre-entry price history', async () => {
  const { values: [rank, neutral, lagRank, lagClose] } = await evaluate(rolling, [
    'rank(close)', 'indneutralize(close,industry)', 'delay(rank(close),1)', 'delay(close,1)',
  ]);
  assert.deepEqual([...rank[1]], [0.2, 0.2, 0.1, 0.1, 0.1]);
  assert.deepEqual([...neutral[1]], [-1, -1, -2, -2, -2]);
  assert.equal(lagRank[1][2], 0.2);
  assert.ok(Number.isNaN(lagRank[10][2]));
  assert.equal(lagClose[10][2], 11);
  assert.ok(Number.isNaN(rank[0][2]));
  assert.ok(Number.isNaN(rank[10][1]));
  const { values: [baseline] } = await evaluate({ ...rolling, membership: [initial] }, ['rank(close)']);
  for (let i = 0; i < 10; i++) assert.deepEqual(rank[i].slice(0, 2), baseline[i].slice(0, 2));
});

test('missing industry is not its own group and cache identity includes dated classification and eligibility', async t => {
  const entries = new Map();
  useStore({ read: async key => entries.get(key), write: async (key, value) => entries.set(key, { value }) });
  t.after(() => useStore(undefined));
  const formulas = ['rank(close)', 'indneutralize(close,industry)'];
  await evaluate(rolling, formulas);
  await evaluate(rolling, formulas);
  assert.equal(entries.size, 1);
  const modified = { ...change, members: change.members.map((m, i) => i < 5 ? { code: m.code } : m) };
  const { values: [, neutral] } = await evaluate({ ...rolling, membership: [initial, modified] }, formulas);
  assert.ok(Number.isNaN(neutral[1][2]));
  assert.equal(entries.size, 2);
  await evaluate({ ...rolling, membership: [initial, { ...change, effective_on: sessions[3] }] }, formulas);
  assert.equal(entries.size, 3);
});

test('removals prevent new signals, not exits; halt and no-price rows differ from missing membership', async () => {
  const { panel, values: [value] } = await evaluate(rolling, ['close']);
  const market = { open: adjustedPrices('open', panel), close: adjustedPrices('close', panel), membership: panel.panel.membership };
  const { horizons: [one], coverage } = measure(value, market, { horizons: [1], from: 0, execution: 'next_open' });
  assert.equal(coverage, 1);
  assert.equal(one.outcomes.signals, 50);
  assert.equal(one.outcomes.exited, 30);
  assert.ok(Math.abs(one.universe - 0.01 / 3) < 1e-12); // S0 exits at 110 after removal; all other returns are zero.
  const result = await run(query, fixture({ halt: { S3: days[1] }, missing: 'S5' }));
  assert.equal(result.tables[0].rows[0].signals, 44);
  assert.match(result.notes.join(' '), /成员日 50，缺收盘价 6/);
  assert.match(result.notes.join(' '), /rolling/);
  const uncovered = await run({ ...query, membership: [{ ...initial, published_on: sessions[0] }, change] });
  assert.match(uncovered.notes.join(' '), /此前 1 个检验交易日名单未知/);
});

test('rolling refuses absent, duplicate, invalid or ambiguous inputs rather than using survivors', async () => {
  for (const change of [
    { codes }, { universe: 'today' }, { trading_dates: [] }, { trading_dates: [sessions[0], sessions[0]] },
    { trading_dates: ['2024-02-30'] }, { membership: [initial, initial] }, { membership: [] }, { market: undefined },
    { membership: [{ ...initial, members: [{ code: 'AAA' }, { code: ' aaa ' }] }] },
    { membership: [{ ...initial, published_on: sessions.at(-1) }] }, { universe_mode: 'snapshot' },
  ]) {
    assert.throws(() => prepare({ ...rolling, ...change }), error => ['invalid_input', 'empty'].includes(error.kind));
  }
  await assert.rejects(run({ ...query, trading_dates: sessions.filter((_, i) => i !== 2) }), /trading_dates/);
  await assert.rejects(run({ ...query, membership: [{ ...initial, members: [{ code: 'S0', weight: 2 }] }] }), /weight/);
});

test('fixed and rolling industry transforms exclude blank labels before constructing groups', async t => {
  const keys = new Set();
  useStore({ read: async () => undefined, write: async key => keys.add(key) });
  t.after(() => useStore(undefined));
  const { universe_mode, trading_dates, membership, ...plain } = query;
  const factor = 'neutral:indneutralize(close,industry)';
  const members = initial.members.map((m, i) => i < 5 ? m : { code: m.code });
  const dynamic = await run({ ...query, factor, membership: [{ ...initial, members }] });
  const args = { ...plain, factor, codes: members.map(m => m.code) };
  for (const blank of ['', '   ']) {
    const quotes = { ...fixture(), groups: async () => ({ industry: members.map(m => m.industry ?? blank) }) };
    const fixed = await run(args, quotes);
    assert.equal(fixed.tables[0].rows[0].signals, 5 * days.length);
    assert.deepEqual(fixed.tables[0].rows, dynamic.tables[0].rows);
  }
  assert.equal([...keys].filter(key => key.startsWith('factors:5.4.0:')).length, 2);
});

test('ordinary evaluations label caller-fixed, dated and survivor snapshots explicitly', async () => {
  const { universe_mode, trading_dates, membership, ...plain } = query;
  assert.match((await run({ ...plain, codes })).notes.join(' '), /fixed/);
  for (const asOf of [undefined, days[0]]) {
    const quotes = { ...fixture(), universe: async () => ({ label: 'snapshot', codes, market: 'us', asOf }) };
    const result = await run({ ...plain, universe: 'fixture' }, quotes);
    assert.match(result.notes.join(' '), asOf ? /as-of/ : /today-only/);
  }
});
