import { columns, createOpenProvider, limitProperty, num, type OpenEndpoint } from '../openCatalog.js';

const RATES: Readonly<Record<string, { path: string; title: string }>> = {
  sofr: { path: 'secured/sofr', title: 'SOFR 担保隔夜融资利率' },
  effr: { path: 'unsecured/effr', title: 'EFFR 有效联邦基金利率' },
  obfr: { path: 'unsecured/obfr', title: 'OBFR 隔夜银行融资利率' },
  tgcr: { path: 'secured/tgcr', title: 'TGCR 三方一般抵押利率' },
  bgcr: { path: 'secured/bgcr', title: 'BGCR 广义一般抵押利率' },
};

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'reference_rates',
    title: '美联储政策利率与隔夜利率',
    summary: '联邦基金利率目标区间、有效联邦基金利率 EFFR、SOFR 等每日数值',
    category: '美国利率与国债',
    aliases: '美联储 联邦基金利率 基准利率 目标区间 隔夜 回购 加息 降息 当前利率 sofr effr fed funds rate',
    market: '美国',
    properties: {
      rate: { type: 'string', enum: Object.keys(RATES), description: '利率品种，默认 effr（含政策目标区间）' },
      limit: limitProperty(20, 250),
    },
    async run(args, client) {
      const { path, title } = RATES[args.rate ?? 'effr'];
      const body = await client.json(`https://markets.newyorkfed.org/api/rates/${path}/last/${args.limit ?? 20}.json`, { ttlMs: 10 * 60 * 1000 });
      return {
        table: {
          title,
          columns: columns(
            ['date', '日期', 'date'], ['rate', '利率', 'number', '%'], ['from', '目标下限', 'number', '%'], ['to', '目标上限', 'number', '%'],
            ['volume', '成交量', 'number', '十亿美元'], ['low', '1% 分位', 'number', '%'], ['high', '99% 分位', 'number', '%'],
          ),
          rows: (body.refRates ?? []).map((item: any) => ({
            date: item.effectiveDate, rate: num(item.percentRate), from: num(item.targetRateFrom), to: num(item.targetRateTo),
            volume: num(item.volumeInBillions), low: num(item.percentPercentile1), high: num(item.percentPercentile99),
          })),
        },
        notes: ['数据来自纽约联储，受 newyorkfed.org 使用条款约束；纽约联储不为本工具背书'],
      };
    },
  },
];

export const nyfedProvider = createOpenProvider('nyfed', '纽约联储', ENDPOINTS);
