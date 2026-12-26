/** The local store for prices and computed factors. Closed until an entry point opens it, so a library user or a test never writes files. */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { readEnv } from '../env.js';
import { DEFAULT_DIRECTORY, FileStore } from '../utils/fileStore.js';

/** About 20 years of daily bars for 5000 stocks, compressed. */
const DEFAULT_MEGABYTES = 2048;

let store: FileStore | undefined;

export function openStore(): void {
  store = undefined;
  if (/^(off|false|0|no)$/i.test(readEnv('FINANCE_CACHE') ?? '')) return;
  const megabytes = Number(readEnv('FINANCE_CACHE_MAX_MB') ?? DEFAULT_MEGABYTES);
  store = new FileStore({
    directory: resolve(readEnv('FINANCE_CACHE_DIR') ?? DEFAULT_DIRECTORY),
    maxBytes: (megabytes > 0 ? megabytes : DEFAULT_MEGABYTES) * 2 ** 20,
  });
}

export function useStore(next: FileStore | undefined): void {
  store = next;
}

export function currentStore(): FileStore | undefined {
  return store;
}

/** Separates what different accounts may read, without storing the credential itself. */
export function accessScope(credential: string): string {
  return createHash('sha256').update(`finance-mcp ${credential}`).digest('hex').slice(0, 16);
}
