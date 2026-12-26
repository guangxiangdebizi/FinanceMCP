import type { Node } from '../../factors/compile.js';
import { createCompiler } from '../../factors/registry.js';
import { planFactors } from '../../factors/request.js';
import { shownTime } from '../../quotes/table.js';
import { columns, limitProperty, type OpenEndpoint } from '../openCatalog.js';
import { ProviderError } from '../types.js';
import { asInput, asInputAsync, assertUniverse, CATEGORY, compactDate, explain, factorColumns, panelNotes, SELECTION, significantValue } from './compute.js';
import { loadPanel, requireQuotes, selectUniverse, today, valuesOf } from './universe.js';

const single = (text: string, name: string): Node => {
  const outputs = createCompiler().formula(text);
  if (outputs.length !== 1) throw new ProviderError('invalid_input', `${name} 只能有一个结果，中间变量请用 := 定义`);
  return outputs[0].node;
};

export const SCREEN_ENDPOINTS: readonly OpenEndpoint[] = [{
  name: 'screen',
  title: '条件选股',
  summary: '在股票池里按公式条件筛选，再按任意指标或因子排序',
  category: CATEGORY,
  aliases: '选股 筛选 条件选股 选币 扫描 超卖 金叉 突破 放量 排名 排序 前十 股票池 公式选股 量化选股 排个序 排一下 前50 前100 低于 高于 成分股 screener scan rank',
  properties: {
    ...SELECTION,
    where: { type: 'string', maxLength: 10_000, description: "条件公式，如 'rsi(14)<30 && close>ma(close,200)' 或 'crossup(macd(12,26,9).dif, macd(12,26,9).dea)'；省略则全部参加排序" },
    rank_by: { type: 'string', maxLength: 10_000, description: "排序公式，如 'pct(close,20)'、'wq12'、'volume/ma(volume,20)'；省略则按成交额" },
    order: { type: 'string', enum: ['desc', 'asc'], description: 'desc 从大到小（默认），asc 从小到大' },
    show: { type: 'string', maxLength: 10_000, description: "结果里另外显示的指标，写法同 factors.compute，如 'rsi(14) atr; 涨幅: 100*pct(close,5)'" },
    date: { type: 'string', description: '按哪一天筛选，格式 YYYY-MM-DD，默认最近一个交易日' },
    limit: limitProperty(20, 500),
  },
  run: (args, _client, ctx) => asInputAsync(async () => {
    const where = args.where && asInput(() => single(args.where, 'where'));
    const rank = asInput(() => single(args.rank_by || 'amount', 'rank_by'));
    const plan = args.show ? asInput(() => planFactors(args.show)) : { items: [], bars: 0 };
    const quotes = requireQuotes(ctx.quotes);
    const end = args.date ? compactDate(args.date) : undefined;
    const universe = await selectUniverse(quotes, args, end ?? today('cn'));
    assertUniverse(plan, universe.codes.length);

    const shown = factorColumns(plan);
    const nodes = [rank, ...(where ? [where] : []), ...shown.map(({ node }) => node)];
    const date = end ?? today(universe.market);
    const loaded = await loadPanel(quotes, universe, nodes, { start: date, end: date });
    const [scores, ...rest] = await valuesOf(nodes, loaded);
    const passed = where ? rest.shift()! : undefined;
    const last = loaded.dates.length - 1;

    const present = loaded.members.map((_, which) => which).filter(which => loaded.members[which].times.at(-1) === loaded.dates[last]);
    const judged = passed ? present.filter(which => Number.isFinite(passed[which][last])) : present;
    const matched = judged.filter(which => !passed || passed[which][last] !== 0);
    const ranked = matched.filter(which => Number.isFinite(scores[which][last]))
      .sort((a, b) => (args.order === 'asc' ? 1 : -1) * (scores[a][last] - scores[b][last]));
    const top = ranked.slice(0, args.limit ?? 20);
    if (top.length === 0) throw new ProviderError('empty', `${universe.label} 里有 ${judged.length} 只可以判断，${shownTime(loaded.dates[last])} 没有一只符合条件`);
    return {
      table: {
        title: `${universe.label} 选股结果 ${shownTime(loaded.dates[last])}`,
        columns: [
          ...columns(['rank', '名次', 'number'], ['code', '代码'], ['close', '收盘', 'number'], ['score', args.rank_by ? `排序值 ${String(args.rank_by).slice(0, 60)}` : '成交额', 'number']),
          ...shown.map(({ meta }) => meta),
        ],
        rows: top.map((which, order) => ({
          rank: order + 1, code: loaded.members[which].code, close: loaded.members[which].fields.close.at(-1), score: significantValue(scores[which][last]),
          ...Object.fromEntries(shown.map(({ meta }, slot) => [meta.key, significantValue(rest[slot][which][last])])),
        })),
        total: ranked.length,
      },
      notes: [
        `${universe.codes.length} 只里，${present.length} 只当天有行情，${judged.length} 只数据够判断条件，${matched.length} 只符合`,
        ...panelNotes(loaded),
        ...explain(plan),
        ...(loaded.members.some(({ code }) => /\.(?:SH|SZ|BJ)$/.test(code)) ? ['没有剔除涨停、ST 和新股，名单里的股票不一定买得到'] : []),
      ],
    };
  }),
}];
