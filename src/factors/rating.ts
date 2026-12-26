/**
 * TradingView's technical rating: 15 votes of moving averages and 11 of oscillators, +1, 0 or -1 each.
 * The result is the mean of the two group means. Votes as in TradingView's own TechnicalRating library
 * (https://www.tradingview.com/script/jDWyb5PG-TechnicalRating/), which is what draws the gauge; its help
 * page describes the ADX vote differently.
 */
import { fieldsOf, type Node } from './compile.js';
import { evaluate, type Instrument } from './evaluate.js';
import { createCompiler } from './registry.js';

interface Vote {
  readonly name: string;
  readonly group: 'ma' | 'oscillator';
  /** Shown value and the two conditions, in the factor language. */
  readonly value: string;
  readonly buy: string;
  readonly sell: string;
}

const average = (kind: 'ma' | 'ema', n: number): Vote => {
  const value = kind === 'ma' ? `mean(close,${n})` : `ema(close,${n})`;
  return { name: `${kind.toUpperCase()}${n}`, group: 'ma', value, buy: `close>${value}`, sell: `close<${value}` };
};
const PERIODS = [10, 20, 30, 50, 100, 200];

const LINES = `
  up := close>ema(close,50); down := close<ema(close,50);
  r := rsi(14); sk := stoch(14,3,3).kv; sd := stoch(14,3,3).dv;
  cci := safediv(close-mean(close,20),0.015*avedev(close,20),0);
  adx := adx(14).adx; plus := adx(14).plus; minus := adx(14).minus;
  ao := ao(5,34); mom := delta(close,10); dif := macd(12,26,9).dif; dea := macd(12,26,9).dea;
  fk := stochrsi(14,14,3,3).fast; fd := stochrsi(14,14,3,3).slow; wr := willr(14);
  bull := eri(13).bull; bear := eri(13).bear; uo := ultosc(7,14,28);
  conv := ichimoku(9,26,52).tenkan; base := ichimoku(9,26,52).kijun;
  spana := delay((conv+base)/2,26); spanb := delay((ts_max(high,52)+ts_min(low,52))/2,26);`;
const rising = (name: string) => `${name}>delay(${name},1)`;
const falling = (name: string) => `${name}<delay(${name},1)`;

const VOTES: readonly Vote[] = [
  ...PERIODS.flatMap(n => [average('ma', n), average('ema', n)]),
  { name: 'HMA9', group: 'ma', value: 'hma(9)', buy: 'close>hma(9)', sell: 'close<hma(9)' },
  { name: 'VWMA20', group: 'ma', value: 'vwma(20)', buy: 'close>vwma(20)', sell: 'close<vwma(20)' },
  {
    name: '一目均衡(9,26,52)', group: 'ma', value: 'base',
    buy: 'spana>spanb && base>spana && conv>base && close>conv', sell: 'spana<spanb && base<spana && conv<base && close<conv',
  },
  { name: 'RSI(14)', group: 'oscillator', value: 'r', buy: `r<30 && ${rising('r')}`, sell: `r>70 && ${falling('r')}` },
  { name: 'STOCH(14,3,3)', group: 'oscillator', value: 'sk', buy: 'sk<20 && sd<20 && sk>sd', sell: 'sk>80 && sd>80 && sk<sd' },
  { name: 'CCI(20)', group: 'oscillator', value: 'cci', buy: `cci<-100 && ${rising('cci')}`, sell: `cci>100 && ${falling('cci')}` },
  { name: 'ADX(14)', group: 'oscillator', value: 'adx', buy: `adx>20 && ${rising('adx')} && plus>minus`, sell: `adx>20 && ${rising('adx')} && plus<minus` },
  {
    name: 'AO(5,34)', group: 'oscillator', value: 'ao',
    buy: 'crossup(ao,0) || (ao>0 && delay(ao,1)>0 && ao>delay(ao,1) && delay(ao,2)>delay(ao,1))',
    sell: 'crossdown(ao,0) || (ao<0 && delay(ao,1)<0 && ao<delay(ao,1) && delay(ao,2)<delay(ao,1))',
  },
  { name: 'MOM(10)', group: 'oscillator', value: 'mom', buy: rising('mom'), sell: falling('mom') },
  { name: 'MACD(12,26,9)', group: 'oscillator', value: 'dif', buy: 'dif>dea', sell: 'dif<dea' },
  { name: 'STOCHRSI(14,14,3,3)', group: 'oscillator', value: 'fk', buy: 'down && fk<20 && fd<20 && fk>fd', sell: 'up && fk>80 && fd>80 && fk<fd' },
  { name: 'WILLR(14)', group: 'oscillator', value: 'wr', buy: `wr<-80 && ${rising('wr')}`, sell: `wr>-20 && ${falling('wr')}` },
  { name: '多空力度(13)', group: 'oscillator', value: 'bull+bear', buy: `up && bear<0 && ${rising('bear')}`, sell: `down && bull>0 && ${falling('bull')}` },
  { name: 'ULTOSC(7,14,28)', group: 'oscillator', value: 'uo', buy: 'uo>70', sell: 'uo<30' },
];

export interface RatedVote {
  readonly name: string;
  readonly group: Vote['group'];
  readonly value: number;
  readonly vote: -1 | 0 | 1;
}

export interface Rating {
  readonly score: number;
  readonly label: string;
  readonly average: number;
  readonly oscillator: number;
  readonly votes: readonly RatedVote[];
  readonly possible: number;
}

/** TradingView's bounds. The outer categories start beyond 0.5, the middle one ends at 0.1. */
export function ratingLabel(score: number): string {
  if (!Number.isFinite(score)) return '数据不足';
  if (score > 0.5) return '强烈看多';
  if (score > 0.1) return '看多';
  if (score >= -0.1) return '中性';
  return score >= -0.5 ? '看空' : '强烈看空';
}

/** Per vote its value and its two conditions. */
function program(): { readonly vote: Vote; readonly nodes: readonly Node[] }[] {
  const outputs = createCompiler().formula(`${LINES}\n${VOTES.map(vote => `${vote.value}; ${vote.buy}; ${vote.sell};`).join('\n')}`);
  return VOTES.map((vote, index) => ({ vote, nodes: outputs.slice(index * 3, index * 3 + 3).map(output => output.node) }));
}

/** Bars the rating needs so that every vote has settled. */
export const ratingHistory = () => Math.max(...program().flatMap(({ nodes }) => nodes.map(node => node.history))) + 1;

export function rate(instrument: Instrument): Rating {
  // A vote whose input is missing does not take part, instead of counting as neutral.
  const usable = program().filter(({ nodes }) => [...fieldsOf(nodes)].every(name => instrument.field(name)));
  const last = evaluate(usable.flatMap(({ nodes }) => nodes), { instruments: [instrument] }).map(([series]) => series[instrument.length - 1]);
  const votes = usable.flatMap(({ vote: { name, group } }, index): RatedVote[] => {
    const [value, buy, sell] = last.slice(index * 3, index * 3 + 3);
    if (!Number.isFinite(value) || Number.isNaN(buy) || Number.isNaN(sell)) return [];
    return [{ name, group, value, vote: buy ? 1 : sell ? -1 : 0 }];
  });
  const mean = (group: Vote['group']) => {
    const own = votes.filter(vote => vote.group === group);
    return own.length > 0 ? own.reduce((sum, { vote }) => sum + vote, 0) / own.length : NaN;
  };
  const [ma, oscillator] = [mean('ma'), mean('oscillator')];
  const groups = [ma, oscillator].filter(Number.isFinite);
  const score = groups.reduce((sum, value) => sum + value, 0) / groups.length;
  return { score, label: ratingLabel(score), average: ma, oscillator, votes, possible: VOTES.length };
}
