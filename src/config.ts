import { readEnv } from './env.js';
import { parseToolProfile, TOOL_PROFILE_SETTING, type ToolProfile } from './providers/catalogTools.js';
import { hasCredentials } from './providers/credentials.js';
import type { SourceProvider } from './providers/extension.js';
import { isFallback, listProviders } from './providers/registry.js';
import { parseView, VIEW_SETTING, type View } from './render/views.js';
import { currentRequestScope, runInRequestScope } from './requestContext.js';

export * from './providers/settings.js';

/** Credentials keyed by CredentialSpec.field, plus the caller's source order and display settings. */
export type RequestContext = {
  sourcePriority?: readonly string[];
  disabled?: string;
  toolProfile?: string;
  view?: string;
  [credentialField: string]: string | readonly string[] | undefined;
};

/**
 * Runs `fn` with the credentials and priority submitted by one request. An
 * undeclared field is an error: ignoring it would make the request look
 * credential-free and let it use the server's own credentials.
 */
export function runWithRequestContext<T>(context: RequestContext, fn: () => Promise<T>): Promise<T> {
  const { sourcePriority, disabled, toolProfile, view, ...fields } = context;
  const declared = new Set(listProviders().flatMap(provider => provider.credentials.map(spec => spec.field)));
  const credentials: Record<string, string> = {};
  for (const [field, value] of Object.entries(fields)) {
    if (!declared.has(field)) throw new Error(`Unknown request context field: ${field}`);
    if (typeof value === 'string' && value.trim()) credentials[field] = value;
  }
  return runInRequestScope({ credentials, sourcePriority, disabled, toolProfile, view }, fn);
}

/** Same shape as a credential spec, so headers and CORS can read it the same way. */
export const DISABLED_SETTING = { env: 'FINANCE_DISABLED', header: 'x-finance-disabled' } as const;

function parseNames(value?: string): string[] {
  return (value ?? '').slice(0, 2048).toLowerCase().split(/[\s,;]+/).filter(Boolean);
}

/**
 * Source IDs and tool names that are switched off. The server's list and the
 * caller's list add up: a caller can switch off more, but cannot switch on what
 * the server operator removed.
 */
export function disabledNames(): readonly string[] {
  return [...parseNames(readEnv(DISABLED_SETTING.env)), ...parseNames(currentRequestScope()?.disabled)];
}

export function isDisabled(name: string): boolean {
  return disabledNames().includes(name.toLowerCase());
}

/** Every registered source that is not switched off, in default order. */
export function getEnabledProviders(): readonly SourceProvider[] {
  return listProviders().filter(provider => !isDisabled(provider.id));
}

/** Sources that need a credential and have one for the current request. */
export function getConfiguredCredentialSources(): string[] {
  return getEnabledProviders()
    .filter(provider => provider.credentials.length > 0 && hasCredentials(provider))
    .map(provider => provider.id);
}

export function getDefaultSourcePriority(): string[] {
  return listProviders().filter(provider => !isFallback(provider)).map(provider => provider.id);
}

export const DEFAULT_SOURCE_PRIORITY: readonly string[] = getDefaultSourcePriority();

/** Unknown names are ignored; sources that were not listed follow in default order. */
export function parseSourcePriority(value?: string | string[]): string[] {
  const defaults = getDefaultSourcePriority();
  const raw = Array.isArray(value) ? value.join(',') : value;
  const requested = (raw ?? '')
    .slice(0, 256)
    .toLowerCase()
    .split(/[\s,>]+/)
    .filter(item => defaults.includes(item));

  return [...new Set([...requested, ...defaults])];
}

export function getSourcePriority(): readonly string[] {
  return currentRequestScope()?.sourcePriority
    ?? parseSourcePriority(readEnv('FINANCE_SOURCE_PRIORITY'));
}

export function getToolProfile(): ToolProfile {
  return parseToolProfile(currentRequestScope()?.toolProfile ?? readEnv(TOOL_PROFILE_SETTING.env));
}

/** A tool argument beats the request header, which beats the server default. */
export function getView(argument?: unknown): View {
  return parseView(argument, currentRequestScope()?.view, readEnv(VIEW_SETTING.env));
}

// 开发态输出便于确认来源（不打印实际凭证值）
if (process.env.NODE_ENV !== 'production') {
  for (const provider of listProviders()) {
    for (const spec of provider.credentials) {
      console.log(`${provider.label} credential source:`, readEnv(spec.env) ? 'env' : 'none');
    }
  }
}
