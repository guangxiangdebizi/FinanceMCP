import { bindCredential } from '../credentials.js';
import { resolveEndpoint } from '../endpoint.js';
import type { CredentialSpec } from '../types.js';

export const QVERIS_CREDENTIAL: CredentialSpec = {
  field: 'qverisApiKey',
  env: 'QVERIS_API_KEY',
  header: 'x-qveris-api-key',
};

const apiKey = bindCredential(QVERIS_CREDENTIAL);
export const withQverisKey = apiKey.run;

export const QVERIS_CONFIG = {
  get API_KEY(): string {
    return apiKey.get();
  },
  get BASE_URL(): string {
    return resolveEndpoint('QVERIS_BASE_URL', 'https://qveris.ai/api/v1').replace(/\/+$/, '');
  },
  DISCOVER_TIMEOUT: 30000,
  EXECUTE_TIMEOUT: 120000,
  MAX_RESPONSE_BYTES: 1024 * 1024,
};
