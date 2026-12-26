import { columns, createOpenProvider, limitProperty, num, type OpenClient, type OpenEndpoint, query } from '../openCatalog.js';
import { parseCsv } from '../openHttp.js';
import { ProviderError } from '../types.js';

const FISCAL = 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od';
const CATEGORY = '美国利率与国债';
const HOUR = 60 * 60 * 1000;
const FIRST_YEAR = 1990;
/** CSV heading → label. Listed by importance, not by maturity. */
const TENORS = [
  ['10 Yr', '10年'], ['2 Yr', '2年'], ['3 Mo', '3个月'], ['30 Yr', '30年'], ['5 Yr', '5年'], ['1 Yr', '1年'], ['1 Mo', '1个月'],
  ['6 Mo', '6个月'], ['7 Yr', '7年'], ['3 Yr', '3年'], ['20 Yr', '20年'], ['2 Mo', '2个月'], ['4 Mo', '4个月'], ['1.5 Month', '1.5个月'],
] as const;

/** Newest first, as published. */
async function yieldsOf(year: number, client: OpenClient) {
  const text = await client.text(`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${year}/all?${query({
    type: 'daily_treasury_yield_curve', field_tdr_date_value: year, _format: 'csv',
  })}`, { ttlMs: HOUR });
  if (!text.startsWith('Date,')) throw new ProviderError('invalid_response', '美国财政部 返回的不是收益率表，请稍后再试');
  return parseCsv(text).filter(row => /^\d{2}\/\d{2}\/\d{4}$/.test(row.Date ?? '')).map(row => {
    const [month, day, fullYear] = row.Date.split('/');
    const [ten, two] = [num(row['10 Yr']), num(row['2 Yr'])];
    return {
      date: `${fullYear}-${month}-${day}`,
      spread: ten !== undefined && two !== undefined ? Number((ten - two).toFixed(2)) : undefined,
      ...Object.fromEntries(TENORS.map(([key]) => [key, num(row[key])])),
    };
  });
}

/** There is one file per year, and a new one appears only with its first trading day. Until then the site answers 404. */
async function latestYields(count: number, year: number, client: OpenClient) {
  const current = await yieldsOf(year, client).catch(error => {
    if (error instanceof ProviderError && error.kind === 'invalid_input') return [];
    throw error;
  });
  return current.length >= count ? current : [...current, ...await yieldsOf(year - 1, client)];
}

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'yield_curve',
    title: '美国国债收益率曲线',
    summary: '每日各期限美债收益率（1 个月到 30 年），附 10 年减 2 年利差',
    category: CATEGORY,
    aliases: '美债 国债 收益率 利率 十年期 10年期 两年期 倒挂 利差 期限 无风险利率 treasury yield curve',
    market: '美国',
    properties: {
      year: { type: 'integer', minimum: FIRST_YEAR, maximum: 2100, description: '年份；不填返回最近的交易日，年初会接上一年' },
      limit: limitProperty(20, 260),
    },
    async run(args, client) {
      const limit = args.limit ?? 20;
      const thisYear = new Date().getUTCFullYear();
      const rows = args.year ? await yieldsOf(args.year, client) : await latestYields(limit, thisYear, client);
      const behind = !args.year && rows.length > 0 && !rows[0].date.startsWith(String(thisYear));
      return {
        table: {
          title: `${args.year ? `${args.year} 年` : ''}美国国债收益率`,
          columns: [
            ...columns(['date', '日期', 'date'], ['spread', '10年-2年利差', 'number', '百分点']),
            ...columns(...TENORS.map(([key, label]) => [key, label, 'number', '%'] as const)).map((column, index) => ({ ...column, priority: index + 2 })),
          ],
          rows: rows.slice(0, limit),
          total: rows.length,
        },
        notes: ['美国财政部公布的面值收益率，利差为负即收益率倒挂', ...(behind ? [`${thisYear} 年还没有数据，以下是 ${thisYear - 1} 年的`] : [])],
      };
    },
  },
  {
    name: 'national_debt',
    title: '美国国债总额',
    summary: '美国联邦政府每日未偿债务总额',
    category: CATEGORY,
    aliases: '美债 国债 规模 债务 总额 政府负债 us national debt',
    market: '美国',
    properties: { limit: limitProperty(20, 1000) },
    async run(args, client) {
      const body = await client.json(`${FISCAL}/debt_to_penny?${query({ sort: '-record_date', 'page[size]': args.limit ?? 20 })}`, { ttlMs: HOUR });
      return {
        table: {
          title: '美国联邦债务',
          columns: columns(['date', '日期', 'date'], ['total', '债务总额', 'number', 'USD'], ['held', '公众持有', 'number', 'USD'], ['intragov', '政府内部持有', 'number', 'USD']),
          rows: body.data.map((item: any) => ({
            date: item.record_date, total: num(item.tot_pub_debt_out_amt), held: num(item.debt_held_public_amt), intragov: num(item.intragov_hold_amt),
          })),
          total: num(body.meta?.['total-count']),
        },
      };
    },
  },
  {
    name: 'average_interest_rates',
    title: '美国国债平均付息利率',
    summary: '存量美债按品种统计的平均利率，每月更新，反映政府利息负担',
    category: CATEGORY,
    aliases: '美债 国债 利息 平均利率 付息成本 treasury average interest rate',
    market: '美国',
    properties: { limit: limitProperty(20, 500) },
    async run(args, client) {
      const body = await client.json(`${FISCAL}/avg_interest_rates?${query({ sort: '-record_date', 'page[size]': args.limit ?? 20 })}`, { ttlMs: HOUR });
      return {
        table: {
          title: '存量美债平均利率',
          columns: columns(['date', '月末', 'date'], ['security', '品种'], ['rate', '平均利率', 'number', '%'], ['type', '类别']),
          rows: body.data.map((item: any) => ({
            date: item.record_date, security: item.security_desc, rate: num(item.avg_interest_rate_amt), type: item.security_type_desc,
          })),
          total: num(body.meta?.['total-count']),
        },
      };
    },
  },
];

export const ustreasuryProvider = createOpenProvider('ustreasury', '美国财政部', ENDPOINTS);
