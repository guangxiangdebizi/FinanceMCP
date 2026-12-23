import { bindCredential } from '../credentials.js';
import { resolveEndpoint } from '../endpoint.js';
import type { CredentialSpec } from '../types.js';

export const TWINGLY_CREDENTIAL: CredentialSpec = {
  field: 'twinglyApiKey',
  env: 'TWINGLY_API_KEY',
  header: 'x-twingly-api-key',
};

const apiKey = bindCredential(TWINGLY_CREDENTIAL);
export const withTwinglyKey = apiKey.run;

export const TWINGLY_CONFIG = {
  get API_KEY(): string {
    return apiKey.get();
  },
  get SEARCH_URL(): string {
    return resolveEndpoint('TWINGLY_BASE_URL', 'https://data.twingly.net/news/b/search/v1/search');
  },
  TIMEOUT: 30000,
  MAX_RESPONSE_BYTES: 4 * 1024 * 1024,
};
