/** Request credentials, log redaction and CORS names, all derived from the provider registry. */
import type { Request } from 'express';
import { DISABLED_SETTING, parseSourcePriority, type RequestContext } from './config.js';
import { TOOL_PROFILE_SETTING } from './providers/catalogTools.js';
import type { CredentialAliases } from './providers/extension.js';
import { listProviders } from './providers/registry.js';
import type { CredentialSpec } from './providers/types.js';
import { VIEW_SETTING } from './render/views.js';

const CONFIG_HEADERS = ['x-smithery-config', 'x-config', 'x-session-config'] as const;
const PRIORITY_HEADER = 'x-finance-source-priority';

/** Sensitive headers no provider declares: proxies and older clients still send them. */
const OTHER_SENSITIVE_HEADERS = [
  'authorization',
  'x-wusla-signature',
  'x-cg-api-key',
  'x-cg-demo-api-key',
  'x-cg-pro-api-key',
];

type RegisteredCredential = { label: string; spec: CredentialSpec; aliases: CredentialAliases };

function registeredCredentials(): RegisteredCredential[] {
  return listProviders().flatMap(provider => provider.credentials.map(spec => ({
    label: provider.label,
    spec,
    aliases: provider.credentialAliases?.[spec.field] ?? {},
  })));
}

function credentialHeaders(): string[] {
  return registeredCredentials().flatMap(({ spec, aliases }) => [spec.header, ...(aliases.headers ?? [])]);
}

export function redactHeaders(headers: Request['headers']): Record<string, unknown> {
  const sensitive = new Set([...OTHER_SENSITIVE_HEADERS, ...CONFIG_HEADERS, ...credentialHeaders()]);
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [
    name,
    sensitive.has(name.toLowerCase()) && value ? '[REDACTED]' : value,
  ]));
}

export function redactUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl, 'http://localhost');
    for (const { aliases } of registeredCredentials()) {
      for (const key of aliases.query ?? []) {
        if (url.searchParams.has(key)) url.searchParams.set(key, '[REDACTED]');
      }
    }
    return `${url.pathname}${url.search}`;
  } catch {
    return rawUrl.split('?')[0];
  }
}

/** Conventional spelling for a lower-case header name: last-event-id becomes Last-Event-Id. */
function displayHeader(name: string): string {
  return name.replace(/(^|-)([a-z])/g, (_match, dash: string, letter: string) => dash + letter.toUpperCase());
}

export function corsAllowedHeaders(): string[] {
  return [
    'Content-Type', 'Accept', 'Authorization', 'Mcp-Session-Id', 'Mcp-Protocol-Version', 'Last-Event-ID',
    'Mcp-Method', 'Mcp-Name', 'X-Tenant-Id',
    ...[...credentialHeaders(), PRIORITY_HEADER, DISABLED_SETTING.header, TOOL_PROFILE_SETTING.header, VIEW_SETTING.header, ...CONFIG_HEADERS].map(displayHeader),
  ];
}

function parseConfigHeader(req: Request): Record<string, unknown> {
  const raw = CONFIG_HEADERS.map(name => req.headers[name]).find(Boolean);
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    console.log('[TOKEN] Failed to parse request config header');
    return {};
  }
}

function text(value: unknown): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first.trim() || undefined : undefined;
}

/** Order: own header, alias headers, bearer token, config header, query parameters. */
function extractCredential(
  req: Request,
  config: Record<string, unknown>,
  { spec, aliases }: RegisteredCredential,
): string | undefined {
  for (const name of [spec.header, ...(aliases.headers ?? [])]) {
    const value = text(req.headers[name]);
    if (value) return value;
  }
  const authorization = req.headers.authorization;
  if (aliases.bearer && authorization?.toLowerCase().startsWith('bearer ')) {
    const value = text(authorization.slice(7));
    if (value) return value;
  }
  const configured = config[spec.env];
  if (typeof configured === 'string' && configured.trim()) return configured.trim();
  return (aliases.query ?? []).map(name => text(req.query[name])).find(Boolean);
}

/** Everything one HTTP request contributes to its credential scope. */
export function requestContextFrom(req: Request): RequestContext {
  const config = parseConfigHeader(req);
  const context: RequestContext = {};
  for (const credential of registeredCredentials()) {
    const value = extractCredential(req, config, credential);
    if (value) context[credential.spec.field] = value;
  }

  const priorityHeader = req.headers[PRIORITY_HEADER];
  const configured = config.FINANCE_SOURCE_PRIORITY ?? config.SOURCE_PRIORITY;
  const priority = typeof priorityHeader === 'string' ? priorityHeader : configured;
  if (typeof priority === 'string' && priority) context.sourcePriority = parseSourcePriority(priority);
  const disabled = text(req.headers[DISABLED_SETTING.header]) ?? text(config[DISABLED_SETTING.env]);
  if (disabled) context.disabled = disabled;
  const profile = text(req.headers[TOOL_PROFILE_SETTING.header]) ?? text(config[TOOL_PROFILE_SETTING.env]);
  if (profile) context.toolProfile = profile;
  const view = text(req.headers[VIEW_SETTING.header]) ?? text(config[VIEW_SETTING.env]);
  if (view) context.view = view;
  return context;
}

/** Log-safe summary: which credentials were sent, never their values. */
export function describeCredentials(context: RequestContext): string {
  return registeredCredentials()
    .map(({ label, spec }) => `Has ${label} Credential: ${Boolean(context[spec.field])}`)
    .join(' | ');
}
