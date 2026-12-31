import assert from 'node:assert/strict';
import test from 'node:test';
import { createCompiler } from '../../build/factors/registry.js';
import { memberAt } from '../../build/factors/evaluate.js';
import { measure } from '../../build/factors/performance.js';
import { useStore } from '../../build/quotes/store.js';
import { CHAIN_GAP_NOTE, factorChain } from '../../build/quotes/transform.js';
import { factorsProvider } from '../../build/providers/factors/index.js';
import { historyFor } from '../../build/providers/factors/membership.js';
import { adjustedPrices, loadPanel, valuesOf } from '../../build/providers/factors/universe.js';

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

const state = (code, status, start, end, publication = start) => ({
  code, state: status, effective_on: sessions[start], published_on: sessions[publication],
  ...(end !== undefined && { valid_through: sessions[end] }),
});
const normal = codes.map(code => state(code, 'active', 0, 4));
const trading_status = [
  ...normal.slice(2),
  state('S0', 'active', 0, 1), state('S0', 'suspended', 2), state('S0', 'active', 3, 4),
  state('S1', 'unlisted', 0), state('S1', 'active', 1, 4),
  state('S2', 'suspended', 1), state('S2', 'active', 2, 4),
  state('S3', 'delisted', 2), state('S4', 'unknown', 2), state('S4', 'active', 3, 4),
];

test('status masks stale prices before nested ranking, industry transforms and time windows', async t => {
  const entries = new Map();
  useStore({ read: async key => entries.get(key), write: async (key, value) => entries.set(key, { value }) });
  t.after(() => useStore(undefined));
  const formulas = ['rank(close)', 'indneutralize(close,industry)', 'delay(close,1)', 'delay(rank(close),1)'];
  await evaluate({ ...query, trading_status: normal }, formulas);
  const args = { ...query, trading_status };
  const { panel, values: [rank, neutral, lag, lagRank] } = await evaluate(args, formulas);
  assert.equal(entries.size, 2);
  assert.equal(rank[0][0], 1 / 9);
  assert.ok(Number.isNaN(neutral[0][0])); // only four eligible peers, below the operator minimum of five
  assert.equal(neutral[5][0], -2);
  assert.ok(Number.isNaN(rank[1][0])); // not listed, despite a price
  assert.equal(lagRank[0][1], 1 / 9);
  assert.equal(rank[1][1], 2 / 9);
  assert.ok(Number.isNaN(rank[2][1]));
  assert.equal(lag[2][2], 3); // last known traded bar before the short suspension
  assert.ok(Number.isNaN(lag[4][3])); // do not bridge an unknown trading day
  assert.ok(Number.isNaN(rank[3][4]));
  assert.ok(Number.isNaN(adjustedPrices('open', panel)[0][2]));
  assert.equal(adjustedPrices('open', panel)[0][3], 110); // resumed, but no longer in the index
  assert.ok(Number.isNaN(rank[0][3]));
  const withFuture = [...trading_status, { code: 'S1', state: 'delisted', effective_on: '2024-01-09', published_on: sessions[0] }];
  assert.deepEqual((await evaluate({ ...query, trading_status: withFuture }, formulas)).values[0], rank);
  assert.equal(entries.size, 2);
});

test('catalog reconciles blocked, unknown, deferred and terminal outcomes independently of member removal', async () => {
  const result = await run({ ...query, trading_status });
  const row = result.tables[0].rows[0];
  assert.deepEqual([row.signals, row.pending, row.blocked, row.unknownEntry, row.missingEntry], [44, 18, 3, 1, 0]);
  assert.deepEqual([row.entered, row.exited, row.unresolved, row.delayed], [22, 21, 1, 2]);
  assert.match(result.notes.join(' '), /正常 44，未上市 1，停牌 1，退市 3，未知 1/);
  const partial = await run({ ...query, trading_status: normal.slice(1) }, fixture({ missing: 'S5' }));
  assert.match(partial.notes.join(' '), /正常 48，未上市 0，停牌 0，退市 0，未知 2/);
  assert.equal(partial.tables[0].rows[0].signals, 43);
});

test('trading status uses disclosed intervals and never falls back to stale states or relisted codes', async () => {
  const status = [...normal, state('S0', 'suspended', 1, 2, 2)];
  assert.deepEqual(prepare({ ...query, trading_status: status }).membership.trading[0],
    ['active', 'active', 'suspended', 'unknown', 'unknown']);
  const late = { ...initial, published_on: sessions[2] };
  assert.deepEqual(prepare({ ...query, membership: [initial, late, change] }).membership.byDate, [0, 0, 1, 1, 1]);
  for (const invalid of [
    [], [...normal, normal[0]], [...normal, state('S0', 'delisted', 1, 3)],
    [...normal, state('S0', 'delisted', 1), state('S0', 'active', 2, 3)],
    [...normal, { code: 'S0', state: 'delisted', effective_on: '2023-12-31', published_on: '2023-12-31' }],
  ]) await assert.rejects(run({ ...query, trading_status: invalid }), error => error.kind === 'invalid_input');
  await assert.rejects(run({ ...query, trading_status: [state('S1', 'suspended', 1)] },
    { panel: async () => assert.fail('no active sessions should request no prices') }), /trading_status/);
});

test('status-aware exits skip zero fills, preserve opening fills and leave terminal gaps unresolved', () => {
  const { membership } = prepare({ ...query, trading_status: normal });
  for (const final of [12, 0]) {
    const prices = [Float64Array.of(10, 11, 0, final)];
    const result = measure([Float64Array.of(1, NaN, NaN, NaN)], { open: prices, close: prices, membership },
      { horizons: [1], execution: 'next_open', from: 0 });
    const { outcomes } = result.horizons[0];
    assert.equal(outcomes.entered, 1);
    assert.equal(outcomes.delayed, final ? 1 : 0);
    assert.equal(outcomes.unresolved, final ? 0 : 1);
    if (final) assert.equal(result.levels[0].mean, 12 / 11 - 1);
  }
});

test('missing active closes reset signal history but do not erase valid opens or change owner indices', async () => {
  const args = { ...query, trading_status: normal };
  for (const missing of [NaN, 0]) {
    const quotes = { panel: async requests => ({
      source: 'fixture',
      bars: requests.map(({ code }) => ({
        code, times: days, notes: [],
        fields: {
          close: code === 'S10' ? new Float64Array(days.length).fill(NaN) : Float64Array.of(10, missing, 12, 13, 14),
          open: Float64Array.of(10, 11, 12, 13, 14),
        },
      })),
    }) };
    const { panel, values: [lag, open] } = await evaluate(args, ['delay(close,2)', 'open'], quotes);
    assert.equal(lag.length, codes.length);
    assert.ok(lag[10].every(Number.isNaN));
    assert.ok(Number.isNaN(lag[1][2]));
    assert.equal(lag[1][4], 12);
    assert.ok(Number.isNaN(open[1][1]));
    assert.equal(adjustedPrices('open', panel)[1][1], 11);
    assert.ok(Number.isNaN(adjustedPrices('close', panel)[1][1]));
  }
});

test('rebuild adjustment chain on active bars, preserving official steps and rejecting stale previous-close anchors', async () => {
  const prices = async (gap, official, previous = 100) => {
    const trading_status = [...normal, state('S1', gap, 1), state('S1', 'active', 2, 4)];
    const close = Float64Array.of(100, 500, 110, 110, 110);
    const factor = official && Float64Array.of(2, NaN, 4, 4, 4);
    const exRights = Float64Array.of(100, previous, 100, 110, 110);
    const stale = factorChain(close, factor, exRights, 'panel');
    const quotes = { panel: async requests => ({
      source: 'fixture',
      bars: requests.map(({ code }) => code !== 'S1' ? { code, times: days, fields: { close }, notes: [] } : ({
        code, times: days, notes: Number.isNaN(previous) ? [CHAIN_GAP_NOTE] : [],
        fields: { close, factor: stale.factor }, adjustmentInputs: { factor, exRights },
      })),
    }) };
    const { panel } = await evaluate({ ...query, trading_status }, ['close'], quotes);
    return { prices: [...adjustedPrices('close', panel)[1]], notes: panel.notes };
  };
  assert.deepEqual((await prices('suspended', false)).prices, [100, NaN, 110, 110, 110]);
  assert.deepEqual((await prices('suspended', true)).prices, [100, NaN, 220, 220, 220]);
  assert.deepEqual((await prices('unknown', true)).prices, [100, NaN, 220, 220, 220]);
  const unanchored = await prices('unknown', false);
  assert.deepEqual(unanchored.prices, [100, NaN, NaN, NaN, NaN]);
  assert.ok(unanchored.notes.includes(CHAIN_GAP_NOTE));
  const repaired = await prices('suspended', false, NaN);
  assert.equal(repaired.prices[2], 110);
  assert.ok(!repaired.notes.includes(CHAIN_GAP_NOTE));
});
