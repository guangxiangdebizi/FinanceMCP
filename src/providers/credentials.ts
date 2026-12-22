import { AsyncLocalStorage } from 'node:async_hooks';
import { readEnv } from '../env.js';
import { currentRequestScope } from '../requestContext.js';
import type { CredentialSpec, DataProvider, ProviderContext } from './types.js';

function hasRequestCredentials(): boolean {
  return Object.values(currentRequestScope()?.credentials ?? {}).some(value => value.trim());
}

/**
 * Tenant boundary: once a request carries any credential, only that request's
 * credentials are used. Server environment values are never mixed in, not even
 * for sources the request has no credential for.
 */
export function resolveCredential(spec: CredentialSpec): string | undefined {
  if (hasRequestCredentials()) {
    return currentRequestScope()?.credentials[spec.field]?.trim() || undefined;
  }
  return readEnv(spec.env);
}

/** Public and local providers need no credential, so they are always ready. */
export function hasCredentials(provider: DataProvider): boolean {
  return provider.credentials.every(spec => Boolean(resolveCredential(spec)));
}

/** A provider can only read the credentials it declared. */
export function createProviderContext(provider: DataProvider, signal?: AbortSignal): ProviderContext {
  return {
    credential(field) {
      const spec = provider.credentials.find(candidate => candidate.field === field);
      return spec && resolveCredential(spec);
    },
    signal,
  };
}

/**
 * Lets existing formatters keep reading a settings object while execute() still
 * takes the credential from its ProviderContext.
 */
export function bindCredential(spec: CredentialSpec) {
  const bound = new AsyncLocalStorage<{ readonly value: string | undefined }>();
  return {
    run<T>(ctx: ProviderContext, fn: () => Promise<T>): Promise<T> {
      return bound.run({ value: ctx.credential(spec.field) }, fn);
    },
    get(): string {
      const store = bound.getStore();
      return (store ? store.value : resolveCredential(spec)) ?? '';
    },
  };
}
