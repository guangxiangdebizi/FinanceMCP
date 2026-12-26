import { fieldsOf, type Node } from '../../factors/compile.js';
import { evaluate, type Instrument } from '../../factors/evaluate.js';
import { patternNames } from '../../factors/library/pattern.js';
import { rate, ratingHistory } from '../../factors/rating.js';
import { createCompiler } from '../../factors/registry.js';
import { barsPerYear, sessionOf, startWithHistory } from '../../quotes/sessions.js';
import { ADJUST_LABELS, shownTime, TIMEFRAME_LABELS } from '../../quotes/table.js';
import type { Timeframe } from '../../quotes/types.js';
import { columns, type OpenEndpoint } from '../openCatalog.js';
import { ProviderError } from '../types.js';
import { asInputAsync, CATEGORY, compactDate, SELECTION, significantValue } from './compute.js';
import { marketOf, requireQuotes, today } from './universe.js';

/** One line of the page: a value and what it currently says. The first reading whose condition holds is shown. */
interface Line {
  readonly group: string;
  readonly name: string;
  readonly value: string;
  readonly percent?: true;
  readonly read: readonly (readonly [condition: string, text: string])[];
}

const DEFINITIONS = `
  m5 := mean(close,5); m10 := mean(close,10); m20 := mean(close,20); m60 := mean(close,60); m120 := mean(close,120); m250 := mean(close,250);
  dif := macd(12,26,9).dif; dea := macd(12,26,9).dea; r := rsi(14); k := kdj(9,3,3).kv; d := kdj(9,3,3).dv; b := percentb(20,2.0);
  adx := adx(14).adx; plus := adx(14).plus; minus := adx(14).minus; st := supertrend(10,3.0).trend; width := bbw(20,2.0); flow := cmf(20); rel := rvol(20);`;

const cross = (fast: string, slow: string): Line['read'] => [
  [`crossup(${fast},${slow})`, '今天金叉'], [`crossdown(${fast},${slow})`, '今天死叉'], [`${fast}>${slow}`, '快线在上，偏多'], ['1', '快线在下，偏空'],
];

const LINES: readonly Line[] = [
  { group: '涨跌', name: '近 1 根涨跌', value: '100*pct(close,1)', percent: true, read: [] },
  { group: '涨跌', name: '近 5 根涨跌', value: '100*pct(close,5)', percent: true, read: [] },
  { group: '涨跌', name: '近 20 根涨跌', value: '100*pct(close,20)', percent: true, read: [] },
  { group: '涨跌', name: '近 60 根涨跌', value: '100*pct(close,60)', percent: true, read: [] },
  { group: '涨跌', name: '250 根高低点之间的位置', value: 'swing(250)', percent: true, read: [['swing(250)>=95', '接近一年最高'], ['swing(250)<=5', '接近一年最低']] },
  { group: '趋势', name: 'MA5', value: 'm5', read: [['close>m5', '收盘在上方'], ['1', '收盘在下方']] },
  { group: '趋势', name: 'MA20', value: 'm20', read: [['close>m20', '收盘在上方'], ['1', '收盘在下方']] },
  { group: '趋势', name: 'MA60', value: 'm60', read: [['close>m60', '收盘在上方'], ['1', '收盘在下方']] },
  { group: '趋势', name: 'MA250', value: 'm250', read: [['close>m250', '收盘在上方'], ['1', '收盘在下方']] },
  {
    group: '趋势', name: '均线排列（5、10、20、60）', value: '(m5>m10)+(m10>m20)+(m20>m60)',
    read: [['m5>m10 && m10>m20 && m20>m60', '多头排列'], ['m5<m10 && m10<m20 && m20<m60', '空头排列'], ['1', '交错，没有一致方向']],
  },
  {
    group: '趋势', name: 'ADX(14)', value: 'adx',
    read: [['adx>=25 && plus>minus', '趋势明显，方向向上'], ['adx>=25', '趋势明显，方向向下'], ['adx<20', '没有明显趋势'], ['1', '趋势一般']],
  },
  { group: '趋势', name: 'SUPERTREND(10,3)', value: 'supertrend(10,3.0).value', read: [['st>0 && delay(st,1)<0', '今天翻多'], ['st<0 && delay(st,1)>0', '今天翻空'], ['st>0', '多头，线在价格下方'], ['1', '空头，线在价格上方']] },
  { group: '动量', name: 'MACD(12,26,9) DIF', value: 'dif', read: cross('dif', 'dea') },
  { group: '动量', name: 'RSI(14)', value: 'r', read: [['r>=70', '超买区'], ['r<=30', '超卖区'], ['1', '中间区域']] },
  { group: '动量', name: 'KDJ(9,3,3) K', value: 'k', read: [['k>=80 && d>=80', '超买区'], ['k<=20 && d<=20', '超卖区'], ...cross('k', 'd')] },
  { group: '动量', name: 'CCI(14)', value: 'cci(14)', read: [['cci(14)>100', '偏强'], ['cci(14)<-100', '偏弱'], ['1', '中间区域']] },
  { group: '波动', name: '布林带位置 %B(20,2)', value: 'b', read: [['b>1', '突破上轨'], ['b<0', '跌破下轨'], ['b>=0.5', '中轨上方'], ['1', '中轨下方']] },
  { group: '波动', name: '布林带宽度(20,2)', value: 'width', percent: true, read: [['width<=ts_min(width,120)*1.05', '接近半年最窄，波动被压缩']] },
  { group: '波动', name: 'ATR(14) 占价格', value: 'natr(14)', percent: true, read: [] },
  { group: '波动', name: '年化波动率(20)', value: 'hv(20)', percent: true, read: [] },
  { group: '量能', name: '成交量是前 20 根均量的几倍', value: 'rel', read: [['rel>=2', '明显放量'], ['rel<=0.5', '明显缩量']] },
  { group: '量能', name: 'CMF(20)', value: 'flow', read: [['flow>0.05', '收盘多在高位，量偏买方'], ['flow<-0.05', '收盘多在低位，量偏卖方'], ['1', '不明显']] },
  { group: '压力支撑', name: '最近上分形', value: 'fractal(2,2).up', read: [['close>fractal(2,2).up', '已经站上'], ['1', '在上方，作压力看']] },
  { group: '压力支撑', name: '最近下分形', value: 'fractal(2,2).down', read: [['close<fractal(2,2).down', '已经跌破'], ['1', '在下方，作支撑看']] },
  { group: '压力支撑', name: '20 根最高价', value: 'ts_max(high,20)', read: [] },
  { group: '压力支撑', name: '20 根最低价', value: 'ts_min(low,20)', read: [] },
];

/** Per line the node of its value and one per condition. */
function program(): Node[][] {
  const outputs = createCompiler().formula(`${DEFINITIONS}\n${LINES.flatMap(({ value, read }) => [value, ...read.map(([condition]) => condition)]).join(';\n')}`);
  let next = 0;
  return LINES.map(({ read }) => outputs.slice(next, next += 1 + read.length).map(output => output.node));
}

/** A line that needs data the source lacks, such as the volume of an index, is left out instead of being guessed. */
function readings(instrument: Instrument) {
  const usable = program().flatMap((nodes, index) => ([...fieldsOf(nodes)].every(name => instrument.field(name)) ? [{ line: LINES[index], nodes }] : []));
  const results = evaluate(usable.flatMap(({ nodes }) => nodes), { instruments: [instrument] }).map(([series]) => series[instrument.length - 1]);
  let next = 0;
  return usable.flatMap(({ line, nodes }) => {
    const [value, ...conditions] = results.slice(next, next += nodes.length);
    return Number.isFinite(value) ? [{ ...line, value, text: line.read[conditions.findIndex(condition => condition > 0)]?.[1] ?? '' }] : [];
  });
}

const RECENT_BARS = 3;

function recentPatterns(instrument: Instrument, times: readonly string[]) {
  const fields = Object.fromEntries(['open', 'high', 'low', 'close'].map(name => [name, instrument.field(name)!]));
  const names = patternNames(fields).slice(-RECENT_BARS).map((text, index, { length }) => ({ text, time: times[times.length - length + index] })).filter(({ text }) => text);
  return names.toReversed().map(({ text, time }) => ({ group: 'K线形态', name: shownTime(time), value: undefined, text }));
}

const BAR_WORDS: Readonly<Record<string, string>> = { daily: '日', weekly: '周', monthly: '月' };

export const SNAPSHOT_ENDPOINTS: readonly OpenEndpoint[] = [{
  name: 'snapshot',
  title: '技术面速览',
  summary: '一次看完一只标的的趋势、动量、波动、量能、压力支撑和技术评级',
  category: CATEGORY,
  aliases: '技术分析 技术面 综合评级 买卖信号 多空 看多看空 趋势判断 支撑位 压力位 金叉死叉 超买超卖 诊断 技术评级 technical analysis rating summary',
  properties: {
    code: { type: 'string', maxLength: 40, description: '代码，如 600519.SH、00700.HK、AAPL、BTCUSDT' },
    market: SELECTION.market,
    timeframe: { type: 'string', enum: ['daily', 'weekly', 'monthly', '60min', '30min', '15min'], description: '默认 daily；分钟只支持加密货币' },
    date: { type: 'string', description: '看哪一天收盘后的情况，格式 YYYY-MM-DD，默认最近' },
  },
  required: ['code'],
  run: (args, _client, ctx) => asInputAsync(async () => {
    const code = String(args.code).trim().toUpperCase();
    const market = marketOf(code, args.market);
    const timeframe: Timeframe = args.timeframe ?? 'daily';
    const end = args.date ? compactDate(args.date) : today(market);
    const bars = Math.max(ratingHistory(), ...program().flat().map(node => node.history + 1));
    const { bars: history, source } = await requireQuotes(ctx.quotes).bars({ code, market, timeframe, start: startWithHistory(end, bars, market, timeframe), end });
    const { times, fields } = history;
    if (times.length === 0) throw new ProviderError('empty', '没有行情');
    const constants: Readonly<Record<string, number>> = { year: barsPerYear(market, timeframe), lot: sessionOf(market).lot };
    const instrument: Instrument = {
      length: times.length,
      field: name => (name in constants ? new Float64Array(times.length).fill(constants[name]) : fields[name]),
    };
    const rating = rate(instrument);
    const votes = (group: 'ma' | 'oscillator') => {
      const own = rating.votes.filter(vote => vote.group === group);
      const count = (value: number) => own.filter(({ vote }) => vote === value).length;
      return `${count(1)} 票看多、${count(0)} 票中性、${count(-1)} 票看空`;
    };
    const newest = times.length - 1;
    const score = (value: number) => (Number.isFinite(value) ? Number(value.toFixed(2)) : undefined);
    return {
      table: {
        title: `${history.code} 技术面速览 ${shownTime(times[newest])}（${TIMEFRAME_LABELS[timeframe] ?? timeframe}，${ADJUST_LABELS[history.adjust]}）`,
        columns: columns(['group', '类别'], ['name', '指标'], ['value', '数值', 'number'], ['text', '现在的状态']),
        rows: [
          { group: '价格', name: '收盘', value: significantValue(fields.close[newest]), text: '' },
          { group: '评级', name: '综合', value: score(rating.score), text: rating.label },
          { group: '评级', name: '均线', value: score(rating.average), text: votes('ma') },
          { group: '评级', name: '振荡指标', value: score(rating.oscillator), text: votes('oscillator') },
          ...recentPatterns(instrument, times),
          ...readings(instrument).map(({ group, name, value, percent, text }) => ({ group, name: (percent ? `${name}（%）` : name).replaceAll('根', BAR_WORDS[timeframe] ?? '根'), value: significantValue(percent ? Number(value.toFixed(2)) : value), text })),
        ],
      },
      notes: [
        `行情来源：${source}`,
        ...history.notes,
        ...(history.live ? [`${shownTime(times[newest])} 的K线还没走完，数值会变`] : []),
        `评级按 TradingView 公开的规则投票，${rating.votes.length}/${rating.possible} 项数据够；均线组和振荡组各自平均后再平均，-1 到 1。没有证据表明它能预测涨跌`,
        ...(times.length < bars ? [`只有 ${times.length} 根K线，长周期指标可能还没收敛`] : []),
      ],
    };
  }),
}];
