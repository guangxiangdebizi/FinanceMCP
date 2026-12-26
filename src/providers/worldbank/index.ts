import { columns, createOpenProvider, matching, num, type OpenEndpoint, query } from '../openCatalog.js';
import { ProviderError } from '../types.js';

/** Common questions by name; any other World Bank code is accepted as well. */
const COMMON: Readonly<Record<string, { code: string; label: string }>> = {
  gdp: { code: 'NY.GDP.MKTP.CD', label: 'GDP 总量（现价美元）' },
  gdp_growth: { code: 'NY.GDP.MKTP.KD.ZG', label: 'GDP 实际增速（%）' },
  gdp_per_capita: { code: 'NY.GDP.PCAP.CD', label: '人均 GDP（现价美元）' },
  inflation: { code: 'FP.CPI.TOTL.ZG', label: 'CPI 通胀率（%）' },
  unemployment: { code: 'SL.UEM.TOTL.ZS', label: '失业率（%，ILO 估算）' },
  population: { code: 'SP.POP.TOTL', label: '总人口' },
  exports_share: { code: 'NE.EXP.GNFS.ZS', label: '出口占 GDP 比重（%）' },
  current_account: { code: 'BN.CAB.XOKA.GD.ZS', label: '经常账户占 GDP 比重（%）' },
};

/** More than every country and year of one indicator (about 270 × 70), so nothing is left on a second page. */
const PAGE_SIZE = 20_000;

/** Rates arrive with 15 digits of estimation detail; totals are kept in full. */
const readable = (value?: number) => (value !== undefined && Math.abs(value) < 1000 ? Number(value.toPrecision(6)) : value);

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'indicator',
    title: '各国宏观经济年度指标',
    summary: '200 多个国家和地区的 GDP、增速、通胀、失业率、人口等年度数据，可多国对比',
    category: '国际宏观',
    aliases: '各国 国家 全球 世界 对比 gdp 经济增长 通胀 cpi 失业率 人口 人均 印度 日本 欧洲 world bank',
    properties: {
      countries: { type: 'array', items: { type: 'string', maxLength: 3 }, description: "国家代码，2 或 3 位，如 ['CN','US','IN']，最多 10 个；WLD 表示全球" },
      indicator: {
        type: 'string',
        maxLength: 60,
        description: `常用：${Object.entries(COMMON).map(([key, { label }]) => `${key} ${label}`).join('、')}；也可直接填世界银行指标代码，如 NY.GDP.MKTP.CD`,
      },
      start_year: { type: 'integer', minimum: 1960, maximum: 2100, description: '起始年份，默认最近 10 年' },
      end_year: { type: 'integer', minimum: 1960, maximum: 2100, description: '结束年份，默认今年' },
    },
    required: ['countries', 'indicator'],
    async run(args, client) {
      const codes = (args.countries as unknown[]).map(code => matching(code, /^[A-Za-z]{2,3}$/, '国家代码应为 2 或 3 位字母，如 CN').toUpperCase());
      if (codes.length > 10) throw new ProviderError('invalid_input', '一次最多查询 10 个国家');
      const name = String(args.indicator).trim();
      const common = Object.hasOwn(COMMON, name.toLowerCase()) ? COMMON[name.toLowerCase()] : undefined;
      const code = common?.code ?? matching(name, /^[A-Za-z0-9]+(\.[A-Za-z0-9]+)+$/, `没有常用指标 ${name.slice(0, 40)}，可用：${Object.keys(COMMON).join('、')}，或填写世界银行指标代码`);
      const end = args.end_year ?? new Date().getUTCFullYear();
      const start = args.start_year ?? end - 10;
      if (start > end) throw new ProviderError('invalid_input', '起始年份不能晚于结束年份');
      const body = await client.json(`https://api.worldbank.org/v2/country/${codes.join(';')}/indicator/${code}?${query({
        format: 'json', per_page: PAGE_SIZE, date: `${start}:${end}`,
      })}`, { ttlMs: 12 * 60 * 60 * 1000 });
      // Unknown codes come back as HTTP 200 with a message in the header; without data for the years, the second part is null.
      if (body[0].message) throw new ProviderError('invalid_input', '世界银行没有这个国家或指标代码');
      const rows = (body[1] ?? []).filter((item: any) => item.value !== null).map((item: any) => ({
        country: item.country.value, year: item.date, value: readable(num(item.value)), code: item.countryiso3code, indicator: item.indicator.value,
      }));
      return {
        table: {
          title: common?.label ?? rows[0]?.indicator,
          columns: columns(['country', '国家'], ['year', '年份'], ['value', '数值', 'number'], ['code', '代码'], ['indicator', '指标']),
          rows,
        },
        notes: [
          '来源：The World Bank: World Development Indicators，CC BY 4.0；年度数据，最近一年可能尚未公布',
          ...(body[0].pages > 1 ? [`结果不完整：世界银行共有 ${body[0].total} 条，这里只取了前 ${body[0].per_page} 条，请减少国家或年份`] : []),
        ],
      };
    },
  },
];

export const worldbankProvider = createOpenProvider('worldbank', '世界银行', ENDPOINTS);
