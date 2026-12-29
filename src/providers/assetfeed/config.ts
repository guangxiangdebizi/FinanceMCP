import type { CredentialSpec } from '../types.js';

export const ASSETFEED_CREDENTIAL: CredentialSpec = {
  field: 'assetfeedApiKey',
  env: 'ASSETFEED_API_KEY',
  header: 'x-assetfeed-api-key',
};
