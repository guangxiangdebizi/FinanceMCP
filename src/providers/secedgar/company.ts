import { readEnv } from '../../env.js';
import { matching, type OpenClient, query } from '../openCatalog.js';
import { ProviderError } from '../types.js';

export const CATEGORY = '美股公告与财报';
export const COMPANY = { type: 'string', maxLength: 20, description: '美股代码（如 AAPL）或 SEC 的 CIK 编号' };
const TICKER_TTL_MS = 24 * 60 * 60 * 1000;

/** SEC asks automated clients to name a contact. Only the person running the server can supply one. */
function headers(): Record<string, string> {
  const agent = readEnv('SEC_USER_AGENT');
  return agent && /^[\x20-\x7e]{3,200}$/.test(agent) ? { 'User-Agent': agent } : {};
}

export const get = (client: OpenClient, url: string, ttlMs = 10 * 60 * 1000) => client.json(url, { headers: headers(), ttlMs });

export async function resolveCik(value: unknown, client: OpenClient): Promise<string> {
  const company = matching(value, /^[A-Za-z0-9.-]{1,20}$/, '请填写美股代码或 CIK 编号').toUpperCase();
  if (/^\d{1,10}$/.test(company)) return company.padStart(10, '0');
  const ticker = company.replace('.', '-');
  const body = await get(client, `https://efts.sec.gov/LATEST/search-index?${query({ keysTyped: ticker })}`, TICKER_TTL_MS);
  const hit = (body.hits?.hits ?? []).find((item: any) => String(item._source?.tickers ?? '').toUpperCase().split(/[\s,]+/).includes(ticker));
  if (!hit) throw new ProviderError('invalid_input', `SEC 没有代码为 ${ticker} 的公司，请核对代码或改用 CIK 编号`);
  return String(hit._id).padStart(10, '0');
}
