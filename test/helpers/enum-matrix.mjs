export const codes = { cn: '600570.SH', us: 'AAPL', hk: '00700.HK', crypto: 'BTCUSDT', fx: 'USDCNH.FXCM',
  repo: '204001.SH', futures: 'CU2501.SHF', fund: '159919.SZ', convertible_bond: '113008.SH', options: '10001313.SH' };
export const profiles = ['auto', 'core', 'lean', 'full'];

function examples(tool, key, value) {
  const common = { ts_code: '600570.SH', start_date: '20250102', end_date: '20250103', [key]: value };
  if (tool === 'index_data') return [{ code: '000300.SH', ...common }];
  if (tool !== 'stock_data' && tool !== 'stock_data_minutes') return [common];
  const markets = key === 'market_type' ? [value] : Object.keys(codes);
  return markets.map(market_type => ({
    code: codes[market_type], market_type, freq: '5min', start_datetime: '20250102093000', end_datetime: '20250102150000',
    ...common,
  }));
}

export async function measureEnums({ getEnabledProviders, runWithRequestContext, getAvailableToolList, toolList, hasCredentials }, toolProfile) {
  const fields = getEnabledProviders().flatMap(provider => provider.credentials.map(spec => spec.field));
  let configurations = 0;
  let catalogMax = 0;
  const failures = [];
  let advertised = 0;
  for (let mask = 0; mask < 2 ** fields.length; mask++) {
    const credentials = Object.fromEntries(fields.filter((_, i) => mask & (1 << i)).map(field => [field, 'offline']));
    for (const disabled of ['', 'binance']) {
      configurations++;
      await runWithRequestContext({ ...credentials, disabled, toolProfile }, async () => {
        const providers = getEnabledProviders().filter(hasCredentials);
        const list = getAvailableToolList();
        const catalog = list.filter(tool => tool.name.startsWith('data_api_'));
        catalogMax = Math.max(catalogMax, JSON.stringify(catalog).length);
        for (const { name, inputSchema } of list.filter(tool => toolList.some(raw => raw.name === tool.name))) {
          const sources = providers.filter(provider => provider.tools.includes(name));
          for (const [key, field] of Object.entries(inputSchema.properties ?? {})) {
            if (key === 'view') continue;
            for (const value of field.enum ?? []) {
              advertised++;
              if (!examples(name, key, value).some(args => sources.some(p => p.supports({ tool: name, args })))) {
                failures.push({ mask, disabled, name, key, value });
              }
            }
          }
        }
      });
    }
  }
  return { failures, advertised, catalogMax, configurations };
}
