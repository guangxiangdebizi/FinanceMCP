import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';

/** The parameter that starts or ends a range is named after the period of the interface. */
const FROM = ['start_date', 'start_m', 'start_q'];
const TO = ['end_date', 'end_m', 'end_q'];
const DATES = ['trade_date', 'ann_date', 'date', 'month', 'quarter', 'datetime', 'end_date'];

/**
 * Stands in for api.tushare.pro and follows its documentation: a request gets the
 * rows that match its codes and dates, at most `limit` of them, with `has_more`
 * set when there are more (https://tushare.pro/document/1?doc_id=130).
 *
 * `apis` maps an interface name to its rows, or to
 *   { rows, limit, date: field the range filters on, reply: (body, count) => Response | undefined }.
 * Rows come back in the order given; a row without the date field matches any
 * range. Returns the requests that were made.
 */
export function upstream(t, apis) {
  const original = { fetch: globalThis.fetch, log: console.log, warn: console.warn, error: console.error };
  t.after(() => { globalThis.fetch = original.fetch; Object.assign(console, { log: original.log, warn: original.warn, error: original.error }); });
  console.log = console.warn = console.error = () => {};
  const requests = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    if (!Object.hasOwn(apis, body.api_name)) return refusal('请指定正确的接口名', 40101);
    const api = Array.isArray(apis[body.api_name]) ? { rows: apis[body.api_name] } : apis[body.api_name];
    const special = api.reply?.(body, requests.filter(request => request.api_name === body.api_name).length);
    if (special) return special;

    const { offset = 0, ...params } = body.params;
    const [from, to] = [FROM, TO].map(names => names.map(name => params[name]).find(Boolean));
    const all = (api.rows ?? []).filter(row => {
      const date = row[api.date ?? DATES.find(name => name in row)];
      return Object.entries(params).every(([name, value]) => FROM.includes(name) || TO.includes(name) || !(name in row) || row[name] === value)
        && (date === undefined || ((!from || date >= from) && (!to || date <= to)));
    });
    const page = all.slice(offset, offset + (api.limit ?? Infinity));
    const fields = body.fields ? body.fields.split(',') : [...new Set(all.flatMap(Object.keys))];
    return Response.json({ code: 0, msg: '', data: {
      fields, items: page.map(row => fields.map(field => row[field] ?? null)), has_more: offset + page.length < all.length,
    } });
  };
  return requests;
}

/** 40203 is a refusal (permission or rate limit), 40101 a malformed request. */
export const refusal = (msg, code = 40203) => Response.json({ code, msg, data: null });
export const RATE_LIMITED = '抱歉，您每分钟最多访问该接口200次，权限的具体详情访问：https://tushare.pro/document/1?doc_id=108。';
export const NO_PERMISSION = '抱歉，您没有接口访问权限，权限的具体详情访问：https://tushare.pro/document/1?doc_id=108。';

/** What an MCP client sees, routing included. */
export async function ask(tool, args) {
  const result = await runWithRequestContext({ tushareToken: 'test' }, () => dispatchTool(tool, args));
  return { isError: result.isError === true, text: result.content.map(item => item.text ?? '').join('\n') };
}

/** Table rows as cells, without the header and the rule below it. */
export const cells = text => text.split('\n').filter(line => line.startsWith('|')).map(line => line.split('|').slice(1, -1).map(cell => cell.trim()));
