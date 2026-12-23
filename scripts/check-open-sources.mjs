/**
 * Calls every credential-free interface once through the real dispatcher:
 *   npm run build && node scripts/check-open-sources.mjs [name-filter] [--print]
 * Needs internet access, so it is not part of the test suite. Exit code 1 if any interface fails.
 */
import { runWithRequestContext } from '../build/config.js';
import { dispatchTool } from '../build/dispatch.js';
import { listProviders } from '../build/providers/registry.js';

const [filter = ''] = process.argv.slice(2).filter(argument => !argument.startsWith('--'));
const print = process.argv.includes('--print');
console.log = () => {}; // tools log to stdout; the report below uses process.stdout

const call = (name, args) => runWithRequestContext({}, () => dispatchTool('data_api_call', { name, arguments: args }));
const top = async () => (await call('polymarket.search', { keyword: 'fed', limit: 1 })).structuredContent.tables[0].rows[0];

const EXAMPLES = {
  'polymarket.search': { keyword: 'fed', limit: 5 },
  'polymarket.top_markets': { limit: 5 },
  'polymarket.event': async () => ({ slug: (await top()).eventSlug }),
  'polymarket.price_history': async () => ({ slug: (await top()).slug, limit: 5 }),
  'polymarket.order_book': async () => ({ slug: (await top()).slug, limit: 3 }),
  'binance.ticker_24h': { symbols: ['BTCUSDT', 'ETH-USDT'] },
  'binance.order_book': { symbol: 'BTCUSDT', limit: 3 },
  'alternativeme.fear_greed': { limit: 3 },
  'secedgar.filings': { company: 'AAPL', form: '10-K', limit: 3 },
  'secedgar.financial_concept': { company: 'AAPL', concept: 'NetIncomeLoss', limit: 4 },
  'secedgar.full_text_search': { phrase: 'tariff', form: '8-K', limit: 3 },
  'ustreasury.yield_curve': { limit: 3 },
  'ustreasury.national_debt': { limit: 2 },
  'ustreasury.average_interest_rates': { limit: 3 },
  'nyfed.reference_rates': { limit: 3 },
  'cftc.positions': { market: 'GOLD', limit: 3 },
  'worldbank.indicator': { countries: ['CN', 'US'], indicator: 'gdp_growth', start_year: 2022 },
  'frankfurter.rates': { symbols: ['CNY', 'JPY'] },
};

const names = listProviders().filter(provider => provider.credentials.length === 0)
  .flatMap(provider => provider.catalog?.documents ?? []).map(document => document.entry.name);
let failed = 0;
const reports = await Promise.all(names.filter(name => name.includes(filter)).map(async name => {
  const started = Date.now();
  try {
    const example = EXAMPLES[name];
    if (!example) throw new Error('no example arguments in this script');
    const result = await call(name, typeof example === 'function' ? await example() : example);
    if (result.isError) throw new Error(result.content[0].text);
    return `ok    ${name} ${Date.now() - started}ms${print ? `\n${result.content[0].text}\n` : ''}`;
  } catch (error) {
    failed++;
    return `FAIL  ${name} ${Date.now() - started}ms ${error.message}`;
  }
}));
process.stdout.write(`${reports.join('\n')}\n${reports.length - failed}/${reports.length} interfaces answered\n`);
process.exitCode = failed ? 1 : 0;
