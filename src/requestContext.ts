import { AsyncLocalStorage } from 'node:async_hooks';

/** Per-request state. Credentials are keyed by CredentialSpec.field and never logged. */
export interface RequestScope {
  readonly credentials: Readonly<Record<string, string>>;
  readonly sourcePriority?: readonly string[];
  /** Sources and tools this caller switched off, unparsed. */
  readonly disabled?: string;
  /** Requested tool profile, unparsed. */
  readonly toolProfile?: string;
  /** Requested view, unparsed. */
  readonly view?: string;
}

const storage = new AsyncLocalStorage<RequestScope>();

export function runInRequestScope<T>(scope: RequestScope, fn: () => Promise<T>): Promise<T> {
  return storage.run(scope, fn);
}

export function currentRequestScope(): RequestScope | undefined {
  return storage.getStore();
}
