import { alternativemeProvider } from './alternativeme/index.js';
import { assetfeedProvider } from './assetfeed/index.js';
import { binanceProvider } from './binance/index.js';
import { bitpontProvider } from './bitpont/index.js';
import { cftcProvider } from './cftc/index.js';
import type { SourceProvider } from './extension.js';
import { factorsProvider } from './factors/index.js';
import { frankfurterProvider } from './frankfurter/index.js';
import { fundamentalsProvider } from './fundamentals/index.js';
import { gildataProvider } from './gildata/index.js';
import { localProvider } from './local/index.js';
import { nyfedProvider } from './nyfed/index.js';
import { polymarketProvider } from './polymarket/index.js';
import { qverisProvider } from './qveris/index.js';
import { secedgarProvider } from './secedgar/index.js';
import { tushareProvider } from './tushare/index.js';
import { twinglyProvider } from './twingly/index.js';
import { ustreasuryProvider } from './ustreasury/index.js';
import { webProvider } from './web/index.js';
import { worldbankProvider } from './worldbank/index.js';

/**
 * Providers at or above this priority are fixed fallbacks: always tried last,
 * and never reordered by FINANCE_SOURCE_PRIORITY or X-Finance-Source-Priority.
 */
export const FALLBACK_PRIORITY = 1000;

const registered = new Map<string, SourceProvider>();

/** Every identifier that could route or leak one provider's credential as another's. */
function credentialKeys(provider: SourceProvider): string[] {
  const keys = provider.credentials.flatMap(spec => [
    `field:${spec.field}`, `env:${spec.env}`, `header:${spec.header}`,
  ]);
  for (const [field, aliases] of Object.entries(provider.credentialAliases ?? {})) {
    if (!provider.credentials.some(spec => spec.field === field)) {
      throw new Error(`Provider ${provider.id} declares aliases for unknown credential ${field}`);
    }
    keys.push(...(aliases.headers ?? []).map(name => `header:${name}`));
    keys.push(...(aliases.query ?? []).map(name => `query:${name}`));
    if (aliases.bearer) keys.push('bearer');
  }
  return keys;
}

function assertRegistrable(provider: SourceProvider): void {
  if (!/^[a-z][a-z0-9_-]*$/.test(provider.id)) throw new Error(`Invalid provider id: ${provider.id}`);
  if (registered.has(provider.id)) throw new Error(`Provider ${provider.id} is already registered`);

  const keys = credentialKeys(provider);
  for (const key of keys) {
    if (key.startsWith('header:') && key !== key.toLowerCase()) {
      throw new Error(`Provider ${provider.id} must declare lower-case headers`);
    }
  }
  if (new Set(keys).size !== keys.length) throw new Error(`Provider ${provider.id} declares a credential twice`);
  for (const other of registered.values()) {
    const clash = credentialKeys(other).find(key => keys.includes(key));
    if (clash) throw new Error(`Providers ${provider.id} and ${other.id} both claim credential ${clash}`);
  }
}

/** Adds a source everywhere at once. Returns a function that removes it again. */
export function registerProvider(provider: SourceProvider): () => void {
  assertRegistrable(provider);
  registered.set(provider.id, provider);
  return () => { registered.delete(provider.id); };
}

/** All providers in default order. */
export function listProviders(): readonly SourceProvider[] {
  return [...registered.values()].sort((left, right) => left.defaultPriority - right.defaultPriority);
}

export function isFallback(provider: SourceProvider): boolean {
  return provider.defaultPriority >= FALLBACK_PRIORITY;
}

// 新增数据源：新建 src/providers/<id>/，然后在这里加一行。
[
  tushareProvider,
  twinglyProvider,
  qverisProvider,
  binanceProvider,
  gildataProvider,
  webProvider,
  localProvider,
  factorsProvider,
  polymarketProvider,
  alternativemeProvider,
  assetfeedProvider,
  bitpontProvider,
  secedgarProvider,
  ustreasuryProvider,
  nyfedProvider,
  cftcProvider,
  worldbankProvider,
  frankfurterProvider,
  fundamentalsProvider,
].forEach(registerProvider);
