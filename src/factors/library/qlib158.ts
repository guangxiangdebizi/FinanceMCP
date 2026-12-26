import { defineFactors, type FactorDraft } from '../definition.js';

/** Microsoft Qlib, qlib/contrib/data/loader.py (Alpha158DL). The rolling ones are used with 5, 10, 20, 30 and 60 days. */
const CANDLE: readonly (readonly [string, string, string])[] = [
  ['kmid', '(close-open)/open', '实体占开盘价的比例'],
  ['klen', '(high-low)/open', '振幅占开盘价的比例'],
  ['kmid2', '(close-open)/(high-low+1e-12)', '实体占振幅的比例'],
  ['kup', '(high-max(open,close))/open', '上影线占开盘价的比例'],
  ['kup2', '(high-max(open,close))/(high-low+1e-12)', '上影线占振幅的比例'],
  ['klow', '(min(open,close)-low)/open', '下影线占开盘价的比例'],
  ['klow2', '(min(open,close)-low)/(high-low+1e-12)', '下影线占振幅的比例'],
  ['ksft', '(2*close-high-low)/open', '收盘偏离当日中点的程度'],
  ['ksft2', '(2*close-high-low)/(high-low+1e-12)', '收盘在当日振幅中的位置'],
  ['open0', 'open/close', '开盘价 ÷ 收盘价'],
  ['high0', 'high/close', '最高价 ÷ 收盘价'],
  ['low0', 'low/close', '最低价 ÷ 收盘价'],
  ['vwap0', 'vwap/close', '均价 ÷ 收盘价'],
];

const MOVES = 'd := delta(close,1);';
const VOLUME_MOVES = 'd := delta(volume,1);';

const ROLLING: readonly (readonly [string, string, string])[] = [
  ['roc', 'delay(close,n)/close', 'n 日前收盘价 ÷ 今天收盘价'],
  ['ma', 'mean(close,n)/close', '均线 ÷ 收盘价'],
  ['std', 'std(close,n)/close', '标准差 ÷ 收盘价'],
  ['beta', 'slope(close,n)/close', '回归斜率 ÷ 收盘价'],
  ['rsqr', 'rsquare(close,n)', '回归拟合优度'],
  ['resi', 'resi(close,n)/close', '回归残差 ÷ 收盘价'],
  ['max', 'ts_max(high,n)/close', 'n 日最高价 ÷ 收盘价'],
  ['min', 'ts_min(low,n)/close', 'n 日最低价 ÷ 收盘价'],
  ['qtlu', 'quantile(close,n,0.8)/close', '80% 分位 ÷ 收盘价'],
  ['qtld', 'quantile(close,n,0.2)/close', '20% 分位 ÷ 收盘价'],
  ['rank', 'ts_rank(close,n)', '收盘价在 n 日里的百分位'],
  ['rsv', '(close-ts_min(low,n))/(ts_max(high,n)-ts_min(low,n)+1e-12)', '收盘价在 n 日区间的位置'],
  ['imax', 'ts_argmax(high,n)/n', '最高价出现在窗口的哪个位置'],
  ['imin', 'ts_argmin(low,n)/n', '最低价出现在窗口的哪个位置'],
  ['imxd', '(ts_argmax(high,n)-ts_argmin(low,n))/n', '最高价与最低价的先后和间隔'],
  ['corr', 'corr(close,log(volume+1),n)', '收盘价与对数成交量的相关'],
  ['cord', 'corr(close/delay(close,1),log(volume/delay(volume,1)+1),n)', '涨跌与量变化的相关'],
  ['cntp', 'mean(close>delay(close,1),n)', '上涨天数占比'],
  ['cntn', 'mean(close<delay(close,1),n)', '下跌天数占比'],
  ['cntd', 'mean(close>delay(close,1),n)-mean(close<delay(close,1),n)', '涨跌天数占比之差'],
  ['sump', `${MOVES} sum(max(d,0),n)/(sum(abs(d),n)+1e-12)`, '上涨幅度占比'],
  ['sumn', `${MOVES} sum(max(-d,0),n)/(sum(abs(d),n)+1e-12)`, '下跌幅度占比'],
  ['sumd', `${MOVES} (sum(max(d,0),n)-sum(max(-d,0),n))/(sum(abs(d),n)+1e-12)`, '涨跌幅度占比之差'],
  ['vma', 'mean(volume,n)/(volume+1e-12)', '均量 ÷ 今天成交量'],
  ['vstd', 'std(volume,n)/(volume+1e-12)', '成交量标准差 ÷ 今天成交量'],
  ['wvma', 'x := abs(close/delay(close,1)-1)*volume; std(x,n)/(mean(x,n)+1e-12)', '成交量加权波动的离散程度'],
  ['vsump', `${VOLUME_MOVES} sum(max(d,0),n)/(sum(abs(d),n)+1e-12)`, '放量幅度占比'],
  ['vsumn', `${VOLUME_MOVES} sum(max(-d,0),n)/(sum(abs(d),n)+1e-12)`, '缩量幅度占比'],
  ['vsumd', `${VOLUME_MOVES} (sum(max(d,0),n)-sum(max(-d,0),n))/(sum(abs(d),n)+1e-12)`, '放量缩量占比之差'],
];

const draft = ([name, formula, note]: readonly [string, string, string], rolling: boolean): FactorDraft => ({
  id: `qlib_${name}`,
  title: `Qlib ${name.toUpperCase()}`,
  params: rolling ? 'n=20' : '',
  formula,
  outputs: rolling ? `:${name.toUpperCase()}{n}:ratio` : `:${name.toUpperCase()}:ratio`,
  note,
});

export const QLIB158 = defineFactors('qlib158', [
  ...CANDLE.map(item => draft(item, false)),
  ...ROLLING.map(item => draft(item, true)),
]);
