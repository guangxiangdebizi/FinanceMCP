import { readEnv } from '../env.js';

/** Upstream address with a server-level override. Plain HTTP is only allowed for local test servers. */
export function resolveEndpoint(envName: string, defaultUrl: string): string {
  const url = new URL(readEnv(envName) ?? defaultUrl);
  const localHttp = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) {
    throw new Error(`${envName} 必须使用 HTTPS（本地回归测试地址除外）`);
  }
  return url.toString();
}
