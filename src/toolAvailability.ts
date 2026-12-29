import { disabledNames, getConfiguredCredentialSources, getEnabledProviders, isDisabled } from './config.js';
import type { LocalCatalog } from './providers/catalogSearch.js';
import type { SourceProvider } from './providers/extension.js';

/**
 * With no credentials, only public/local capabilities are advertised. Once a
 * credential scope exists, the visible set is limited to that scope. A keyed
 * source that backs no tool of its own only adds catalog entries, so its key
 * alone does not create a scope and hide the public tools.
 */
export function getActiveProviders(): readonly SourceProvider[] {
  const configured = new Set(getConfiguredCredentialSources());
  const enabled = getEnabledProviders();
  return enabled.some(provider => configured.has(provider.id) && provider.tools.length > 0)
    ? enabled.filter(provider => configured.has(provider.id))
    : enabled.filter(provider => provider.credentials.length === 0 || configured.has(provider.id));
}

/**
 * Sources the catalog tools may reach: the active ones plus every credential-free
 * catalog. Public data grants no tenant anything new, and however many sources join,
 * tools/list still grows by the same three tools.
 */
export function getCatalogProviders(): readonly SourceProvider[] {
  const open = getEnabledProviders().filter(provider => provider.credentials.length === 0 && provider.catalog);
  const providers = [...new Set([...getActiveProviders(), ...open])];
  const disabled = new Set(disabledNames().filter(name => name.includes('.')));
  if (!disabled.size) return providers;
  return providers.map(provider => {
    const catalog = provider.catalog as LocalCatalog | undefined;
    const scoped = catalog?.excluding?.(disabled);
    return scoped && scoped !== catalog ? { ...provider, catalog: scoped } : provider;
  });
}

export function isToolBacked(name: string): boolean {
  return !isDisabled(name) && getActiveProviders().some(provider => provider.tools.includes(name));
}
