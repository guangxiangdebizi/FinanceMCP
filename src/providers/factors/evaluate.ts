import { EXECUTIONS, measure, MIN_NAMES, similarity, type Execution, type HorizonResult } from '../../factors/performance.js';
import { createCompiler } from '../../factors/registry.js';
import { planFactors } from '../../factors/request.js';
import { addMonths, startWithHistory } from '../../quotes/sessions.js';
import { shownTime } from '../../quotes/table.js';
import { convertUnit } from '../../utils/units.js';
import { columns, type OpenEndpoint } from '../openCatalog.js';
import { ProviderError } from '../types.js';
import { asInput, asInputAsync, assertUniverse, CATEGORY, compactDate, explain, factorColumns, panelNotes, SELECTION } from './compute.js';
import { adjustedPrices, loadPanel, requireQuotes, selectUniverse, today, valuesOf } from './universe.js';

const HORIZONS = [1, 5, 10, 20];
const DEFAULT_MONTHS = 12;
/** What a factor often turns out to be in disguise. */
const STYLES: readonly (readonly [label: string, formula: string])[] = [
  ['20 日成交额', 'mean(amount,20)'], ['价格高低', 'close'], ['20 日波动率', 'std(returns,20)'], ['20 日涨幅', 'pct(close,20)'],
];
const EXECUTION_TEXT: Readonly<Record<Execution, string>> = {
  next_open: '收盘后算出因子，次日开盘买入，持有到期后开盘卖出',
  next_close: '收盘后算出因子，次日收盘买入，持有到期后收盘卖出',
  same_close: '用算因子的那个收盘价买入，实际做不到，只用来和别人的结果对照',
};

const percent = (value: number, digits = 3) => (Number.isFinite(value) ? Number(convertUnit(value, '小数', '%').toFixed(digits)) : undefined);
const number = (value: number, digits: number) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : undefined);

function verdict({ ic, t, dates }: HorizonResult): string {
  if (!Number.isFinite(t)) return '样本太少，看不出';
  if (Math.abs(t) < 2) return `和没有预测力分不开（t=${t.toFixed(1)}，${dates} 天）`;
  const direction = ic > 0 ? '因子越大，之后涨得越多' : '因子越大，之后涨得越少';
  return Math.abs(t) < 3 ? `${direction}，但证据偏弱（|t|<3）` : `${direction}，在这段样本里显著`;
}

export const EVALUATE_ENDPOINTS: readonly OpenEndpoint[] = [{
  name: 'evaluate',
  title: '因子检验',
  summary: '检验一个因子能不能预测之后的涨跌：Rank IC、t 值、分组收益、换手和风格相关',
  category: CATEGORY,
  aliases: '因子检验 因子有效性 IC ICIR Rank IC 分层回测 分组收益 单因子测试 有没有用 有用 没用 有效 预测能力 换手率 alpha 回测 factor evaluation backtest quantile',
  properties: {
    ...SELECTION,
    factor: { type: 'string', maxLength: 10_000, description: "一个因子或公式，如 'wq12'、'reversal(5)' 或 '-pct(close,5)'" },
    start_date: { type: 'string', description: '开始日，格式 YYYY-MM-DD，默认截止日前一年' },
    end_date: { type: 'string', description: '截止日，格式 YYYY-MM-DD，默认最近' },
    horizons: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 250 }, description: `持有几个交易日，默认 [${HORIZONS.join(',')}]` },
    execution: { type: 'string', enum: [...EXECUTIONS], description: 'next_open=次日开盘成交（默认） next_close=次日收盘 same_close=当天收盘' },
  },
  required: ['factor'],
  run: (args, _client, ctx) => asInputAsync(async () => {
    const plan = asInput(() => planFactors(args.factor));
    const shown = factorColumns(plan);
    if (shown.length !== 1) throw new ProviderError('invalid_input', `一次检验一个因子，这里有 ${shown.length} 个输出。多输出的指标要写明用哪个，如 macd(12,26,9).dif`);
    if (plan.items[0].cumulative) throw new ProviderError('invalid_input', `${plan.items[0].name} 从头累计，数值取决于从哪天开始算，不能横向比较。请改用变化量，如 delta(obv,20)/sum(volume,20)`);
    if (plan.items[0].repaints) throw new ProviderError('invalid_input', `${plan.items[0].name} 会随之后的K线改变，检验出来的结果是假的`);
    const horizons = [...new Set<number>(args.horizons?.length ? args.horizons : HORIZONS)].sort((a, b) => a - b);
    const execution: Execution = args.execution ?? 'next_open';

    const quotes = requireQuotes(ctx.quotes);
    const asked = args.end_date ? compactDate(args.end_date) : undefined;
    const draft = asked ?? today('cn');
    const start = args.start_date ? compactDate(args.start_date) : addMonths(draft, -DEFAULT_MONTHS);
    const universe = await selectUniverse(quotes, args, start);
    if (universe.codes.length < MIN_NAMES) throw new ProviderError('invalid_input', `因子检验至少要 ${MIN_NAMES} 只标的，这里只有 ${universe.codes.length} 只。请给出 universe，如 crypto:50 或 000300.SH`);
    assertUniverse(plan, universe.codes.length);
    const end = asked ?? today(universe.market);
    if (start >= end) throw new ProviderError('invalid_input', 'start_date 要早于 end_date');

    const styles = STYLES.map(([, formula]) => createCompiler().formula(formula)[0].node);
    const nodes = [shown[0].node, ...styles];
    const limits = universe.market === 'cn' ? ['up_limit'] : [];
    const loaded = await loadPanel(quotes, universe, nodes, { start: startWithHistory(start, 0, universe.market, 'daily'), end }, limits);
    const from = loaded.dates.findIndex(date => date >= start);
    if (from < 0) throw new ProviderError('empty', '所选标的在检验区间内没有行情');
    const [values, ...style] = await valuesOf(nodes, loaded);
    const [open, close] = [adjustedPrices('open', loaded), adjustedPrices('close', loaded)];
    const upper = loaded.members.some(({ fields }) => fields.up_limit) ? adjustedPrices('up_limit', loaded) : undefined;
    const shut = upper && open.map((row, which) => row.map((price, date) => Number(price >= upper[which][date] * (1 - 1e-6))));
    const result = measure(values, { open, close, shut }, { horizons, execution, from });
    if (result.horizons.every(({ dates }) => dates === 0)) throw new ProviderError('empty', `没有一天同时有 ${MIN_NAMES} 只以上的因子值和之后的收益`);

    const buckets = result.horizons[0].quantiles.length;
    const similar = STYLES.map(([label], index) => ({ label, value: similarity(values, style[index], from) }))
      .filter(({ value }) => Number.isFinite(value)).map(({ label, value }) => `${label} ${value.toFixed(2)}`);
    const main = result.horizons[0];
    return {
      table: {
        title: `因子检验 ${plan.items[0].name}：${universe.label}，${shownTime(loaded.dates[from])} 至 ${shownTime(loaded.dates.at(-1)!)}`,
        columns: columns(
          ['horizon', '持有天数', 'number'], ['ic', 'Rank IC', 'number'], ['t', 't 值', 'number'], ['icir', 'ICIR', 'number'], ['positive', 'IC 为正的天数占比', 'number', '%'],
          ...(buckets ? [['excess', '最高组比全体', 'number', '%'] as const, ['spread', '最高组减最低组', 'number', '%'] as const] : []), ['dates', '天数', 'number'],
          ...Array.from({ length: buckets }, (_, index) => [`q${index + 1}`, `第 ${index + 1} 组${index === 0 ? '（因子最小）' : index === buckets - 1 ? '（因子最大）' : ''}`, 'number', '%'] as const),
          ['universe', '全体平均', 'number', '%'],
        ),
        rows: result.horizons.map(item => ({
          horizon: item.horizon, ic: number(item.ic, 4), t: number(item.t, 2), icir: number(item.icir, 3), positive: percent(item.positive, 1), dates: item.dates,
          ...(buckets > 0 && { excess: percent(item.quantiles[buckets - 1] - item.universe), spread: percent(item.quantiles[buckets - 1] - item.quantiles[0]) }),
          ...Object.fromEntries(item.quantiles.map((value, index) => [`q${index + 1}`, percent(value)])), universe: percent(item.universe),
        })),
      },
      notes: [
        `结论：${verdict(main)}。方向按因子原样，没有翻转`,
        ...(result.levels ? [`因子只有 ${result.levels.length} 种取值，不分组。每种取值之后 ${main.horizon} 天的平均收益：${result.levels.map(({ value, count, mean }) => `${Number(value.toPrecision(4))} → ${percent(mean)}%（${count} 次）`).join('，')}`] : []),
        `成交方式：${EXECUTION_TEXT[execution]}${shut ? `；次日开盘涨停买不到，剔除 ${result.blocked} 次` : universe.market === 'cn' ? '；没有涨跌停价，买不到的也算进去了，最高组收益偏高' : ''}`,
        `每天中位数 ${result.names} 只有因子值，覆盖率 ${percent(result.coverage, 1)}%${result.names < 30 ? '。不到 30 只，单日 IC 噪声很大' : ''}`,
        ...(Number.isFinite(result.turnover) ? [`最高组每天换掉 ${percent(result.turnover, 1)}% 的标的；收益没有扣手续费、印花税和滑点`] : ['收益没有扣手续费、印花税和滑点']),
        ...(similar.length > 0 ? [`和常见风格的相关：${similar.join('，')}。绝对值高说明它可能只是换了写法的旧因子，结果没有做中性化`] : []),
        universe.asOf ? `成分股取 ${shownTime(universe.asOf)} 的名单` : universe.given ? '标的是你给定的，结果不能推广到全市场' : '名单是今天的，已经跌出名单的标的没算进去，结果会偏好看',
        ...(universe.market === 'cn' ? ['A 股基本不能融券卖空，最高组减最低组只作参考，看最高组比全体'] : []),
        ...(!buckets && !result.levels ? ['样本量或因子取值种类不足，未计算分组收益。'] : []),
        'Rank IC 取全部有效日均值；ICIR 按持有天数间隔抽样，用均值除以样本标准差，两者可能异号。t 值用 Newey-West 修正重叠持有期，未校正多重检验。',
        ...panelNotes(loaded),
        ...explain(plan),
      ],
    };
  }),
}];
