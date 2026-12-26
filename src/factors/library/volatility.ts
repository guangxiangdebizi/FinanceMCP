import { defineFactors } from '../definition.js';

/** How much the price moves, whatever the direction. */
export const VOLATILITY = defineFactors('volatility', [
  { id: 'tr', title: '真实波幅', aliases: 'trange true_range', params: '', formula: 'tr', outputs: ':TR:change', note: '当日振幅与昨收跳空中最大的一个' },
  { id: 'atr', title: '平均真实波幅', aliases: '真实波动幅度均值 average_true_range', params: 'n=14', formula: 'rma(tr,n)', outputs: ':ATR:change', note: '平均每根K线波动多少元，常用来定止损距离（Wilder 平滑；通达信用简单平均，见 atrma）' },
  { id: 'atrma', title: '平均真实波幅（简单平均）', params: 'n=14', formula: 'mean(tr,n)', outputs: ':ATRMA:change', note: '通达信、同花顺口径' },
  { id: 'natr', title: '归一化真实波幅', aliases: 'normalized_atr normalized_average_true_range', params: 'n=14', formula: '100*rma(tr,n)/close', outputs: ':NATR:percent', note: 'ATR 占收盘价百分之几，可以跨标的比较' },
  { id: 'adr', title: '平均振幅', aliases: 'average_daily_range', params: 'n=14', formula: 'mean(high-low,n)', outputs: ':ADR:change', note: '不计跳空的平均振幅' },
  { id: 'amplitude', title: '振幅', aliases: '日振幅', params: '', formula: '100*(high-low)/delay(close,1)', outputs: ':振幅:percent', note: '最高减最低，除以昨收' },
  { id: 'stddev', title: '标准差', aliases: 'std 总体标准差 standard_deviation', params: 'n=20 k=1.0', formula: 'k*stdp(close,n)', outputs: ':STDDEV:change', note: '收盘价的总体标准差（除以 n），与 TA-Lib 一致' },
  { id: 'variance', title: '方差', params: 'n=20', formula: 'varp(close,n)', outputs: ':VAR:number', note: '收盘价的总体方差（除以 n）' },
  { id: 'bbw', title: '布林带宽度', aliases: '带宽 bandwidth bollinger_bandwidth bollinger_band_width', params: 'n=20 k=2.0', formula: '100*2*k*stdp(close,n)/mean(close,n)', outputs: ':BBW:percent', note: '带宽占中轨百分之几；缩到历史低位常预示变盘' },
  { id: 'percentb', title: '布林带位置 %B', aliases: '%b percent_b', params: 'n=20 k=2.0', formula: '(close-(mean(close,n)-k*stdp(close,n)))/(2*k*stdp(close,n))', outputs: ':%B:ratio', note: '0 在下轨，1 在上轨，超出范围表示突破' },
  { id: 'mass', title: '梅斯线', aliases: 'massi 质量指数 mass_index', params: 'n=9 m=25', formula: 'r := ema(high-low,n); sum(r/ema(r,n),m)', outputs: ':MASS:number', note: '升破 27 再跌破 26.5，视为可能反转（Dorsey 1992）' },
  { id: 'cvi', title: '蔡金波动率', aliases: 'chaikin_volatility', params: 'n=10 m=10', formula: '100*pct(ema(high-low,n),m)', outputs: ':CVI:percent', note: '振幅均值比 m 日前变化百分之几' },
  { id: 'rvi', title: '相对波动指数', aliases: 'relative_volatility_index', params: 'n=14 m=10', formula: 's := stdp(close,m); d := delta(close,1); u := rma(d>0 ? s : 0,n); v := rma(d<0 ? s : 0,n); safediv(100*u,u+v,50)', outputs: ':RVI:score', note: '把 RSI 的涨跌幅换成标准差，>50 上行时波动更大（Dorsey 1993）' },
  { id: 'ulcer', title: '溃疡指数', aliases: 'ulcer_index', params: 'n=14', formula: 'd := 100*(close/ts_max(close,n)-1); sqrt(mean(d*d,n))', outputs: ':ULCER:percent', note: '只计回撤的波动，越大持有越难受（Martin 1987）' },
  { id: 'hv', title: '历史波动率', aliases: 'volatility 年化波动率 hvol historical_volatility realized_volatility 波动率', params: 'n=20', formula: '100*std(log(close/delay(close,1)),n)*sqrt(year)', outputs: ':HV:percent', note: '对数收益的样本标准差，已年化（证券按 252 天，加密货币按 365 天）' },
  { id: 'parkinson', title: 'Parkinson 波动率', params: 'n=20', formula: '100*sqrt(mean(log(high/low)^2,n)/(4*log(2))*year)', outputs: ':PARKINSON:percent', note: '用最高最低价估计，已年化；忽略跳空，会低估（1980）' },
  { id: 'garman_klass', title: 'Garman-Klass 波动率', aliases: 'gk', params: 'n=20', formula: '100*sqrt(mean(0.5*log(high/low)^2-(2*log(2)-1)*log(close/open)^2,n)*year)', outputs: ':GK:percent', note: '用开高低收估计，已年化；假设没有跳空（1980）' },
  { id: 'rogers_satchell', title: 'Rogers-Satchell 波动率', aliases: 'rogerssatchell rs_vol', params: 'n=20', formula: '100*sqrt(mean(log(high/close)*log(high/open)+log(low/close)*log(low/open),n)*year)', outputs: ':RSVOL:percent', note: '有趋势时也不偏，已年化（1991）' },
  { id: 'yang_zhang', title: 'Yang-Zhang 波动率', aliases: 'yz', params: 'n=20', formula: 'o := log(open/delay(close,1)); c := log(close/open); rs := mean(log(high/close)*log(high/open)+log(low/close)*log(low/open),n); w := 0.34/(1.34+(n+1)/(n-1)); 100*sqrt((var(o,n)+w*var(c,n)+(1-w)*rs)*year)', outputs: ':YZ:percent', note: '兼顾跳空和趋势，估计误差最小，已年化（2000）' },
  { id: 'vol_ratio', title: '长短波动比', params: 'n1=10 n2=60', formula: 'std(returns,n1)/std(returns,n2)', outputs: ':波动比:ratio', note: '>1 表示近期波动在放大' },
]);
