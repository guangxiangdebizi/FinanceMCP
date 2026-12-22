/**
 * Credential scenarios for the tools/list snapshot. Shared by the generator
 * (run once against the pre-registry build) and by the regression test.
 */
const CREDENTIALS = [
  { id: 'tushare', field: 'tushareToken', env: 'TUSHARE_TOKEN', header: 'X-Tushare-Token' },
  { id: 'twingly', field: 'twinglyApiKey', env: 'TWINGLY_API_KEY', header: 'X-Twingly-Api-Key' },
  { id: 'qveris', field: 'qverisApiKey', env: 'QVERIS_API_KEY', header: 'X-Qveris-Api-Key' },
];
const PRIORITIES = [undefined, 'tushare', 'twingly', 'qveris', 'binance', 'qveris,twingly', 'web,local,unknown'];

export const CREDENTIAL_ENV_NAMES = CREDENTIALS.map(item => item.env);

function subsets() {
  return Array.from({ length: 2 ** CREDENTIALS.length }, (_, mask) => (
    CREDENTIALS.filter((_item, bit) => mask & (1 << bit))
  ));
}

/** Each scenario: request credentials, server environment, and a priority from either place. */
export function scenarios() {
  const result = [];
  const label = items => items.map(item => item.id).join('+') || 'none';
  for (const priority of PRIORITIES) {
    for (const items of subsets()) {
      const suffix = `priority=${priority ?? 'default'}`;
      const shared = { request: items, priority };
      result.push({ name: `request=${label(items)} env=none ${suffix}`, ...shared, env: [] });
      if (items.length > 0) {
        result.push({ name: `request=none env=${label(items)} ${suffix}`, request: [], env: items, priority });
        // A shared server credential must not change what this tenant sees.
        result.push({ name: `request=${label(items)} env=all ${suffix}`, ...shared, env: CREDENTIALS });
      }
    }
  }
  return result;
}

/** Runs the scenario in process and returns the exact JSON text of the tool list. */
export async function toolListJson(scenario, { config, dispatch }) {
  const saved = {};
  for (const name of [...CREDENTIAL_ENV_NAMES, 'FINANCE_SOURCE_PRIORITY']) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
  for (const item of scenario.env) process.env[item.env] = `env-${item.id}`;
  try {
    const context = Object.fromEntries(scenario.request.map(item => [item.field, `request-${item.id}`]));
    if (scenario.priority) context.sourcePriority = config.parseSourcePriority(scenario.priority);
    return await config.runWithRequestContext(context, async () => (
      JSON.stringify(dispatch.getAvailableToolList())
    ));
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
