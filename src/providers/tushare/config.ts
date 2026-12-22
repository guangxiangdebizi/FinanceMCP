import { bindCredential } from '../credentials.js';
import type { CredentialSpec } from '../types.js';

export const TUSHARE_CREDENTIAL: CredentialSpec = {
  field: 'tushareToken',
  env: 'TUSHARE_TOKEN',
  header: 'x-tushare-token',
};

const token = bindCredential(TUSHARE_CREDENTIAL);
export const withTushareToken = token.run;

export const TUSHARE_CONFIG = {
  /** 每次读取时解析，只属于当前请求。 */
  get API_TOKEN(): string {
    return token.get();
  },

  /** Tushare 服务器地址 */
  API_URL: "https://api.tushare.pro",

  /** 超时 ms */
  TIMEOUT: 30000,
};
