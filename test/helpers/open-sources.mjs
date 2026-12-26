/** Shared by the tests of the credential-free sources: a stubbed fetch and a call through the public tool. */
import { runWithRequestContext } from '../../build/config.js';
import { dispatchTool } from '../../build/dispatch.js';
import { clearOpenCache } from '../../build/providers/openHttp.js';

/** Replaces fetch for one test. `answer(url)` returns a Response, or a value to send as JSON. */
export function stubFetch(t, answer) {
  const original = globalThis.fetch;
  const requests = [];
  clearOpenCache();
  globalThis.fetch = async (url, init) => {
    requests.push(decodeURIComponent(String(url).replace(/\+/g, ' ')));
    const body = await answer(requests.at(-1), requests.length, init);
    return body instanceof Response ? body : new Response(JSON.stringify(body));
  };
  t.after(() => { globalThis.fetch = original; });
  return requests;
}

/** Freezes the clock, so that "today" means the day the answers were recorded. */
export const freezeDate = (t, now) => t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });

/** One catalog call without any credential. `rows` have the columns that were moved into `common` put back. */
export async function callOpen(name, args = {}, view = 'full') {
  const result = await runWithRequestContext({}, () => dispatchTool('data_api_call', { name, arguments: args, view }));
  const [table] = result.structuredContent?.tables ?? [];
  return {
    isError: result.isError === true,
    text: result.content[0].text,
    table,
    notes: result.structuredContent?.notes ?? [],
    rows: table?.rows.map(row => ({ ...table.common, ...row })) ?? [],
  };
}
