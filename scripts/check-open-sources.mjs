/**
 * Calls every credential-free interface through the real dispatcher:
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

/** One set of arguments per interface, or several where the upstream answers differ in kind. */
const EXAMPLES = {
  'polymarket.search': { keyword: 'fed', limit: 5 },
  'polymarket.top_markets': { limit: 5 },
  'polymarket.event': async () => ({ slug: (await top()).eventSlug }),
  'polymarket.price_history': async () => ({ slug: (await top()).slug, limit: 5 }),
  'polymarket.order_book': async () => ({ slug: (await top()).slug, limit: 3 }),
  'binance.ticker_24h': { symbols: ['BTCUSDT', 'ETH-USDT'] },
  'binance.order_book': { symbol: 'BTCUSDT', limit: 3 },
  'bitpont.aave_usdc': {},
  'alternativeme.fear_greed': { limit: 3 },
  'secedgar.filings': { company: 'AAPL', form: '10-K', limit: 3 },
  'secedgar.financial_concept': [
    { company: 'AAPL', concept: 'NetCashProvidedByUsedInOperatingActivities', period: 'quarterly', limit: 4 }, // filed as year-to-date sums
    { company: 'NVDA', concept: 'EarningsPerShareDiluted', limit: 8 }, // two stock splits
    { company: 'TSM', concept: 'revenue', limit: 3 }, // IFRS, two currencies
  ],
  'secedgar.full_text_search': { phrase: 'tariff', form: '8-K', limit: 3 },
  'ustreasury.yield_curve': { limit: 3 },
  'ustreasury.national_debt': { limit: 2 },
  'ustreasury.average_interest_rates': { limit: 3 },
  'nyfed.reference_rates': { limit: 3 },
  'cftc.positions': [{ market: '原油', limit: 3 }, { market: 'HENRY HUB', limit: 3 }],
  'worldbank.indicator': { countries: ['CN', 'US'], indicator: 'gdp_growth', start_year: 2022 },
  'frankfurter.rates': { symbols: ['CNY', 'JPY'] },
};

const catalogs = listProviders().filter(provider => provider.credentials.length === 0 && provider.catalog)
  .map(provider => provider.catalog.documents.map(document => document.entry.name).filter(name => name.includes(filter))
    .flatMap(name => [EXAMPLES[name]].flat().map(example => ({ name, example }))));
let failed = 0;

async function check({ name, example }) {
  const started = Date.now();
  try {
    if (!example) throw new Error('no example arguments in this script');
    const result = await call(name, typeof example === 'function' ? await example() : example);
    if (result.isError) throw new Error(result.content[0].text);
    return `ok    ${name} ${Date.now() - started}ms${print ? `\n${result.content[0].text}\n` : ''}`;
  } catch (error) {
    failed++;
    return `FAIL  ${name} ${Date.now() - started}ms ${error.message}`;
  }
}

// One source after another would be slow, but each source gets its calls one by one: SEC allows 10 requests a second.
const reports = (await Promise.all(catalogs.map(async cases => {
  const lines = [];
  for (const item of cases) lines.push(await check(item));
  return lines;
}))).flat();
process.stdout.write(`${reports.join('\n')}\n${reports.length - failed}/${reports.length} calls answered\n`);
process.exitCode = failed ? 1 : 0;
