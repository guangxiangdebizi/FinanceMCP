import { columns, createOpenProvider, limitProperty, matching, num, type OpenEndpoint, query } from '../openCatalog.js';
import { ProviderError } from '../types.js';
import { BENCHMARK_LABELS, benchmarkOf } from './benchmarks.js';

/** Codes have six characters and at least one digit, which no contract name of that length has. */
const CONTRACT_CODE = /^(?=.*\d)[0-9A-Z+]{6}$/;

function selection(value: unknown): { readonly title: string; readonly where: string } {
  const benchmark = benchmarkOf(String(value));
  if (benchmark) return { title: `${benchmark.label}（${benchmark.code}）`, where: `cftc_contract_market_code = '${benchmark.code}'` };
  const text = matching(value, /^[A-Za-z0-9 .,&/#()+-]{2,60}$/, `没有这个常用品种，可用：${BENCHMARK_LABELS.join('、')}；也可填英文合约名或 CFTC 合约代码`).toUpperCase();
  return {
    title: text,
    where: CONTRACT_CODE.test(text) ? `cftc_contract_market_code = '${text}'` : `contains(upper(contract_market_name), '${text}')`,
  };
}

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'positions',
    title: '期货持仓报告 COT',
    summary: '美国期货市场的投机与套保多空持仓，每周更新两次，覆盖黄金、原油、美元指数、美股指数、比特币等',
    category: '期货持仓',
    aliases: '持仓报告 投机 套保 基金 多头 空头 净多 黄金 原油 白银 铜 外汇 cot cftc commitments of traders',
    market: '美国',
    properties: {
      market: {
        type: 'string',
        maxLength: 60,
        description: `常用品种取其基准合约，中英文都可以：${BENCHMARK_LABELS.join('、')}；其他填英文合约名（匹配名称的任意部分）或 6 位 CFTC 合约代码`,
      },
      limit: limitProperty(20, 200),
    },
    required: ['market'],
    async run(args, client) {
      const { title, where } = selection(args.market);
      const body: any[] = await client.json(`https://publicreporting.cftc.gov/resource/6dca-aqww.json?${query({
        $where: where,
        $order: 'report_date_as_yyyy_mm_dd DESC, open_interest_all DESC',
        $limit: args.limit ?? 20,
      })}`, { ttlMs: 60 * 60 * 1000 });
      if (body.length === 0) throw new ProviderError('empty', `CFTC 没有名称或代码为 ${title} 的合约，常用品种：${BENCHMARK_LABELS.join('、')}`);
      const contracts = new Set(body.map(item => item.cftc_contract_market_code)).size;
      return {
        table: {
          title: `CFTC 持仓：${title}`,
          columns: columns(
            ['date', '统计日', 'date'], ['name', '合约与交易所'], ['net', '投机净多', 'number', '手'], ['long', '投机多头', 'number', '手'], ['short', '投机空头', 'number', '手'],
            ['openInterest', '总持仓', 'number', '手'], ['hedgeLong', '套保多头', 'number', '手'], ['hedgeShort', '套保空头', 'number', '手'], ['code', '合约代码'],
          ),
          rows: body.map(item => {
            const [long, short] = [num(item.noncomm_positions_long_all), num(item.noncomm_positions_short_all)];
            return {
              date: item.report_date_as_yyyy_mm_dd?.slice(0, 10),
              name: item.market_and_exchange_names,
              net: long !== undefined && short !== undefined ? long - short : undefined,
              long,
              short,
              openInterest: num(item.open_interest_all),
              hedgeLong: num(item.comm_positions_long_all),
              hedgeShort: num(item.comm_positions_short_all),
              code: item.cftc_contract_market_code,
            };
          }),
        },
        notes: [
          '传统分类、仅期货。2026-12-14 起每周两个统计日：周一的数据周三公布，周三的数据周五公布；此前每周一个（周二），所以相邻两行不一定相隔一周',
          ...(contracts > 1 ? [`名称相符的合约不止一个，这里出现了 ${contracts} 个，按统计日和总持仓排序；只看其中一个请填合约代码`] : []),
        ],
      };
    },
  },
];

export const cftcProvider = createOpenProvider('cftc', '美国 CFTC', ENDPOINTS);
