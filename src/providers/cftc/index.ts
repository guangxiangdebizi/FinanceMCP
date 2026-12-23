import { columns, createOpenProvider, limitProperty, matching, num, type OpenEndpoint, query } from '../openCatalog.js';

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'positions',
    title: '期货持仓报告 COT',
    summary: '美国期货市场每周的投机与套保多空持仓，覆盖黄金、原油、美元指数、美股指数、比特币等',
    category: '期货持仓',
    aliases: '持仓报告 投机 套保 基金 多头 空头 净多 黄金 原油 白银 铜 外汇 cot cftc commitments of traders',
    properties: {
      market: { type: 'string', maxLength: 60, description: '英文品种名，在合约名称中匹配，如 GOLD、CRUDE OIL、BITCOIN、E-MINI S&P 500、JAPANESE YEN' },
      limit: limitProperty(20, 200),
    },
    required: ['market'],
    async run(args, client) {
      const market = matching(args.market, /^[A-Za-z0-9 .,&/#()-]{2,60}$/, '品种请用英文名，如 GOLD').toUpperCase();
      const body: any[] = await client.json(`https://publicreporting.cftc.gov/resource/6dca-aqww.json?${query({
        $where: `starts_with(upper(contract_market_name), '${market}')`,
        $order: 'report_date_as_yyyy_mm_dd DESC, open_interest_all DESC',
        $limit: args.limit ?? 20,
      })}`, { ttlMs: 60 * 60 * 1000 });
      return {
        table: {
          title: `CFTC 持仓：${market}`,
          columns: columns(
            ['date', '统计日', 'date'], ['name', '合约'], ['net', '投机净多', 'number', '手'], ['long', '投机多头', 'number', '手'], ['short', '投机空头', 'number', '手'],
            ['openInterest', '总持仓', 'number', '手'], ['hedgeLong', '套保多头', 'number', '手'], ['hedgeShort', '套保空头', 'number', '手'], ['exchange', '交易所合约全称'],
          ),
          rows: body.map(item => {
            const [long, short] = [num(item.noncomm_positions_long_all), num(item.noncomm_positions_short_all)];
            return {
              date: item.report_date_as_yyyy_mm_dd?.slice(0, 10),
              name: item.contract_market_name,
              exchange: item.market_and_exchange_names,
              net: long !== undefined && short !== undefined ? long - short : undefined,
              long,
              short,
              openInterest: num(item.open_interest_all),
              hedgeLong: num(item.comm_positions_long_all),
              hedgeShort: num(item.comm_positions_short_all),
            };
          }),
        },
        notes: ['传统分类、仅期货；统计日的持仓通常在当周稍后公布，不是实时数据'],
      };
    },
  },
];

export const cftcProvider = createOpenProvider('cftc', '美国 CFTC', ENDPOINTS);
