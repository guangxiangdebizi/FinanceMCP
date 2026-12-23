import { getConfiguredCredentialSources } from './config.js';
import type { SourceProvider } from './providers/extension.js';
import { listProviders } from './providers/registry.js';

/**
 * With no credentials, only public/local capabilities are advertised. Once a
 * credential scope exists, the visible set is limited to that scope.
 */
export function getActiveProviders(): readonly SourceProvider[] {
  const configured = new Set(getConfiguredCredentialSources());
  return configured.size > 0
    ? listProviders().filter(provider => configured.has(provider.id))
    : listProviders().filter(provider => provider.credentials.length === 0);
}

/**
 * Sources the catalog tools may reach: the active ones plus every credential-free
 * catalog. Public data grants no tenant anything new, and however many sources join,
 * tools/list still grows by the same three tools.
 */
export function getCatalogProviders(): readonly SourceProvider[] {
  const open = listProviders().filter(provider => provider.credentials.length === 0 && provider.catalog);
  return [...new Set([...getActiveProviders(), ...open])];
}

export function isToolBacked(name: string): boolean {
  return getActiveProviders().some(provider => provider.tools.includes(name));
}
