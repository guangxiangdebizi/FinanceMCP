import { columns, createOpenProvider, limitProperty, num, type OpenEndpoint, query, utcDay } from '../openCatalog.js';

const LABELS: Readonly<Record<string, string>> = {
  'Extreme Fear': '极度恐惧', Fear: '恐惧', Neutral: '中性', Greed: '贪婪', 'Extreme Greed': '极度贪婪',
};

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'fear_greed',
    title: '加密货币恐惧与贪婪指数',
    summary: '0（极度恐惧）到 100（极度贪婪）的每日情绪指数',
    category: '加密货币',
    aliases: '恐慌 恐惧 贪婪 情绪 指数 比特币 币圈 fear greed index',
    market: '加密货币',
    properties: { limit: limitProperty(30, 365) },
    async run(args, client) {
      const body = await client.json(`https://api.alternative.me/fng/?${query({ limit: args.limit ?? 30 })}`, { ttlMs: 10 * 60 * 1000 });
      return {
        table: {
          title: '恐惧与贪婪指数',
          columns: columns(['date', '日期', 'date'], ['value', '指数', 'number'], ['label', '情绪']),
          rows: (body.data ?? []).map((item: any) => ({
            date: utcDay(item.timestamp, '秒'), value: num(item.value), label: LABELS[item.value_classification] ?? item.value_classification,
          })),
        },
        notes: ['数据来自 alternative.me，只针对加密市场，不适用于股市'],
      };
    },
  },
];

export const alternativemeProvider = createOpenProvider('alternativeme', 'Alternative.me', ENDPOINTS);
