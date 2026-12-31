/** Compare a rolling history to independently collected daily records. No network or market data calls. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { TRADING_STATES } from '../../build/factors/evaluate.js';
import { historyFor, MEMBERSHIP_FIELDS } from '../../build/providers/factors/membership.js';
import { isoDate } from '../../build/providers/openCatalog.js';
import { validateAgainstSchema } from '../../build/utils/jsonSchemaLite.js';

const string = { type: 'string' };
const historySchema = {
  type: 'object', required: ['market', 'trading_dates', 'membership', 'universe_mode'],
  properties: { ...MEMBERSHIP_FIELDS, market: string, start_date: string, end_date: string },
};
const referenceSchema = {
  type: 'array', items: {
    type: 'object', required: ['date', 'ref'],
    properties: {
      date: string, ref: string, codes: { type: 'array', items: string }, sha256: string,
      status: {
        type: 'array', items: {
          type: 'object', required: ['code', 'state'], properties: { code: string, state: { ...string, enum: [...TRADING_STATES] } },
        },
      },
    },
  },
};

function validate(data, schema) {
  const errors = validateAgainstSchema(data, schema);
  if (errors.length) throw Error(errors[0]);
}

const compact = day => isoDate(day).replaceAll('-', '');

function names(codes) {
  const unique = new Set(codes.map(code => code.trim().toUpperCase()));
  if (!unique.size || unique.has('') || unique.size !== codes.length) throw Error('Expected nonempty distinct codes');
  return unique;
}

export function checkUniverse(input, reference) {
  validate(input, historySchema);
  validate(reference, referenceSchema);
  const start = isoDate(input.start_date ?? input.trading_dates[0]);
  const end = isoDate(input.end_date ?? input.trading_dates.at(-1));
  const { membership, codes } = historyFor(input, compact(start), compact(end));
  const index = new Map(codes.map((code, i) => [code, i]));
  const samples = new Map();
  for (const row of reference) {
    const day = isoDate(row.date);
    if (samples.has(day) || day < start || day > end) throw Error('Duplicate or out-of-range reference date');
    if ((row.codes !== undefined) === (row.sha256 !== undefined)) throw Error('Expected either codes or sha256');
    if (row.sha256 !== undefined && !/^[a-f0-9]{64}$/.test(row.sha256)) throw Error('Invalid reference digest');
    if (row.codes) names(row.codes);
    if (row.status) names(row.status.map(item => item.code));
    samples.set(day, row);
  }
  const sessions = new Map(input.trading_dates.map((day, i) => [isoDate(day), i]).filter(([day]) => start <= day && day <= end));
  const rows = [...new Set([...sessions.keys(), ...samples.keys()])].sort().map(date => {
    const i = sessions.get(date);
    const expected = samples.get(date);
    const snapshot = i === undefined ? undefined : membership.snapshots[membership.byDate[i]];
    const members = snapshot?.members.filter(Boolean).map(item => item.code).sort();
    if (members?.some(code => code.includes(','))) throw Error('Comma is reserved as the digest separator');
    const sha256 = members && createHash('sha256').update(members.join(',')).digest('hex');
    const wanted = expected?.codes && names(expected.codes);
    const actual = new Set(members);
    const missing = members && wanted ? [...wanted].filter(code => !actual.has(code)) : undefined;
    const extra = members && wanted ? members.filter(code => !wanted.has(code)) : undefined;
    const comparison = i === undefined ? 'missing_session' : !members ? 'unknown_membership' : !expected ? 'missing_reference'
      : (wanted ? !missing.length && !extra.length : expected.sha256 === sha256) ? 'match' : 'difference';
    const status = expected?.status?.map(item => {
      const code = item.code.trim().toUpperCase();
      const observed = membership.trading?.[index.get(code)]?.[i] ?? 'unknown';
      const result = observed === 'unknown' || item.state === 'unknown' ? 'unknown' : observed === item.state ? 'match' : 'difference';
      return { code, observed, expected: item.state, result };
    });
    const checked = new Set(status?.map(item => item.code));
    const statusUnchecked = members?.filter(code => !checked.has(code)).length;
    return { date, ref: expected?.ref, comparison, count: members?.length, sha256, missing, extra, status, statusUnchecked };
  });
  const states = rows.flatMap(row => row.status ?? []);
  return {
    sessions: rows.length, matches: rows.filter(row => row.comparison === 'match').length,
    membershipUnknown: rows.filter(row => row.count === undefined).length,
    membershipUnchecked: rows.filter(row => !row.ref).length,
    statusChecks: states.length, statusMatches: states.filter(state => state.result === 'match').length,
    statusUnknown: states.filter(state => state.result === 'unknown').length,
    statusUnchecked: rows.reduce((sum, row) => sum + (row.statusUnchecked ?? 0), 0), rows,
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 4) throw Error('Usage: node test/eval/check-universe.mjs HISTORY.json REFERENCE.json');
    const report = checkUniverse(...process.argv.slice(2).map(file => JSON.parse(readFileSync(file, 'utf8'))));
    console.log(JSON.stringify(report, null, 2));
    if (report.matches !== report.sessions || report.statusMatches !== report.statusChecks) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid JSON' : error.message);
    process.exitCode = 1;
  }
}
