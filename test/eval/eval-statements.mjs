/** Local-only summary of authorized exports. Never write amounts, identifiers, raw rows or error payloads. */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fundamentalsProvider } from '../../build/providers/fundamentals/index.js';
import { sum } from '../../build/financial/facts.js';

const run = async input => {
  const result = await fundamentalsProvider.catalog.call('fundamentals.audit', input, {
    credential() { throw new Error('No credential access'); },
  });
  return result.tables[0].rows;
};

function sourceCounts(side) {
  return {
    expected: side.expected, reported: side.reported, absent: side.absent.length, missing: side.missing.length,
    duplicate: side.duplicates.length, excluded: side.excluded.length, partial_page: side.partial_page,
    latest_only: side.latest_only, edition: side.edition?.status, gap: side.edition?.reason,
    balance: side.balance?.status,
  };
}

export async function statementSummary(input) {
  const rows = await run(input);
  const reversed = await run({ ...input, left: input.right, right: input.left });
  if (reversed.length !== rows.length || rows.some(({ concept, status, delta }, i) => {
    const other = reversed[i];
    return concept !== other.concept || status !== other.status ||
      (delta === undefined ? other.delta !== undefined : other.delta === undefined || sum([delta, other.delta]) !== '0');
  })) throw new Error('Inconsistent source order');
  const c = rows[0].coverage;
  return {
    period: c.period, start: c.start, end: c.end, as_of: input.as_of, selection: input.selection,
    expected: c.expected, comparable: c.comparable, equal: c.equal, rounding_overlap: c.rounding_overlap,
    different: c.different, incomparable: c.incomparable, insufficient: c.insufficient, duplicate: c.duplicate,
    unverified: c.unverified, distinct_origins_declared: c.distinct_origins_declared, independence_verified: false,
    left: sourceCounts(c.left), right: sourceCounts(c.right),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const inputs = JSON.parse(readFileSync(process.argv[2] ?? 0, 'utf8'));
    if (!Array.isArray(inputs) || !inputs.length) throw new Error();
    const summaries = [];
    for (const input of inputs) summaries.push(await statementSummary(input));
    console.log(JSON.stringify(summaries, null, 2));
  } catch {
    console.error('Expected a nonempty JSON array of valid fundamentals.audit requests with symmetric comparisons.');
    process.exitCode = 1;
  }
}
