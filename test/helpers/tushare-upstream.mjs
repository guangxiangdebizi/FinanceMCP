import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { INTERFACES, undocumented } from './tushare.mjs';

const fixture = name => JSON.parse(readFileSync(new URL(`../fixtures/tushare/${name}.json`, import.meta.url), 'utf8'));
export const official = fixture('official-samples');
export const statements = fixture('public-statements');

export const rowsOf = ({ fields, rows }) => rows.map(row => Object.fromEntries(fields.map((field, index) => [field, row[index]])));
/** Line items of one report in the shape of the Hong Kong and US interfaces. */
export const itemRows = (items, extra = {}) => Object.entries(items).map(([ind_name, ind_value]) => ({ ts_code: 'X', name: 'X', end_date: '20241231', ...extra, ind_name, ind_value }));

export const refused = { code: 40203, msg: '抱歉，您没有访问该接口的权限 secret-detail', data: null };

/** `limit` rows per request, `offset` for the rest, has_more while there is more: https://tushare.pro/document/1?doc_id=130 */
export const paged = (rows, limit) => ({ offset = 0 }) => Object.assign(rows.slice(offset, offset + limit), { hasMore: offset + limit < rows.length });

function reply(answer, body) {
  if (!Array.isArray(answer)) return answer;
  // Only requested fields come back, so a forgotten one shows up in the test
  const fields = body.fields ? body.fields.split(',') : [...new Set(answer.flatMap(Object.keys))];
  return { code: 0, msg: null, data: { fields, items: answer.map(row => fields.map(field => row[field] ?? null)), has_more: answer.hasMore ?? false } };
}

/**
 * Runs a tool the way a client does. `upstream` maps an interface to rows, an error
 * payload, or a function of the parameters. A request with a parameter or field the
 * documentation does not have fails the test, as in tushare.mjs.
 */
export async function ask(tool, args, upstream) {
  const saved = { fetch: globalThis.fetch, log: console.log, warn: console.warn, error: console.error };
  const requests = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const answer = upstream[body.api_name] ?? [];
    return new Response(JSON.stringify(reply(typeof answer === 'function' ? answer(body.params) : answer, body)));
  };
  console.log = console.warn = console.error = () => {};
  try {
    const result = await runWithRequestContext({ tushareToken: 'test' }, () => dispatchTool(tool, args));
    assert.deepEqual(requests.flatMap(({ api_name, params, fields }) => [
      ...(INTERFACES.includes(api_name) ? [] : [`${api_name} is missing from tushare-contract.json`]),
      ...undocumented(api_name, 'params', Object.keys(params).filter(name => name !== 'offset')),
      ...undocumented(api_name, 'fields', fields?.split(',') ?? []),
    ]), []);
    return { text: result.content[0].text, isError: result.isError === true, requests };
  } finally {
    globalThis.fetch = saved.fetch;
    Object.assign(console, { log: saved.log, warn: saved.warn, error: saved.error });
  }
}

/** Markdown tables as [column title → cell] objects. */
export function tablesOf(text) {
  const cells = line => line.split('|').slice(1, -1).map(cell => cell.trim());
  const lines = text.split('\n');
  return lines.flatMap((line, index) => {
    if (!/^\|-/.test(lines[index + 1] ?? '')) return [];
    const titles = cells(line);
    const rows = [];
    for (let next = index + 2; lines[next]?.startsWith('|'); next += 1) rows.push(Object.fromEntries(cells(lines[next]).map((cell, column) => [titles[column], cell])));
    return [rows];
  });
}
export const linesOf = (text, pattern) => text.split('\n').filter(line => pattern.test(line));
