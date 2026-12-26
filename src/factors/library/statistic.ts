import { defineFactors } from '../definition.js';
import { dominantPeriod, dominantPhase, phasor, sineWave, trendMode } from '../hilbert.js';
import * as native from '../natives.js';

export const STATISTIC = defineFactors('statistic', [
  { id: 'slope', title: '回归斜率', aliases: 'linearreg_slope', params: 'n=14', formula: 'slope(close,n)', outputs: ':SLOPE:change', note: 'n 日回归直线每天涨多少元' },
  { id: 'slope_pct', title: '归一化回归斜率', params: 'n=20', formula: '100*slope(close,n)/close', outputs: ':SLOPE%:percent', note: '每天涨百分之几，可以跨标的比较' },
  { id: 'linreg_angle', title: '回归角度', aliases: 'linearreg_angle', params: 'n=14', formula: 'atan(slope(close,n))*180/acos(-1)', outputs: ':ANGLE:number', note: '随价格单位变化，跨标的比较请用 slope_pct' },
  { id: 'intercept', title: '回归截距', aliases: 'linearreg_intercept', params: 'n=14', formula: 'intercept(close,n)', outputs: ':INTERCEPT:price', note: 'n 日回归直线在窗口第一天的值' },
  { id: 'rsquare', title: '回归拟合优度', aliases: 'r2', params: 'n=20', formula: 'rsquare(close,n)', outputs: ':R2:ratio', note: '越接近 1，走势越像一条直线' },
  { id: 'zscore', title: '标准分', aliases: 'z分数', params: 'n=20', formula: '(close-mean(close,n))/std(close,n)', outputs: ':ZSCORE:ratio', note: '偏离均值几个样本标准差' },
  { id: 'median', title: '中位数', params: 'n=30', formula: 'median(close,n)', outputs: ':MEDIAN:price', note: 'n 日收盘价中位数' },
  { id: 'percentrank', title: '百分位排名', aliases: '历史分位 percent_rank', params: 'n=100', formula: '100*ts_below(close,n)', outputs: ':分位:score', note: '之前 n 日里有百分之几低于今天' },
  { id: 'skew', title: '偏度', aliases: 'skewness', params: 'n=30', formula: 'skew(close,n)', outputs: ':SKEW:ratio', note: '收盘价的样本偏度；收益率偏度用 ret_skew' },
  { id: 'kurt', title: '峰度', aliases: 'kurtosis', params: 'n=30', formula: 'kurt(close,n)', outputs: ':KURT:ratio', note: '收盘价的样本超额峰度，正态分布为 0' },
  { id: 'avgdev', title: '平均绝对偏差', params: 'n=14', formula: 'avedev(close,n)', outputs: ':AVGDEV:change', note: '离均值的平均距离' },
  { id: 'autocorr', title: '收益自相关', params: 'n=60 lag=1', formula: 'corr(returns,delay(returns,lag),n)', outputs: ':自相关:ratio', note: '正值有惯性，负值易反转' },
  { id: 'entropy', title: '价格熵', params: 'n=10', formula: 'p := close/sum(close,n); sum(-p*log(p)/log(2),n)', outputs: ':ENTROPY:number', note: '价格分布越均匀越大' },
]);

export const CYCLE = defineFactors('cycle', [
  { id: 'ht_dcperiod', title: '希尔伯特主导周期', params: '', native: dominantPeriod, outputs: ':主导周期:number', note: '当前周期大约几根K线（6 到 50）' },
  { id: 'ht_dcphase', title: '希尔伯特主导周期相位', params: '', native: dominantPhase, outputs: ':相位:number', note: '周期走到多少度' },
  { id: 'ht_phasor', title: '希尔伯特相量', params: '', native: phasor, outputs: 'inphase:同相:number quadrature:正交:number', note: '主导周期的两个分量' },
  { id: 'ht_sine', title: '希尔伯特正弦波', params: '', native: sineWave, outputs: 'sine:正弦:ratio lead:领先正弦:ratio', note: '两线交叉提示周期转折，盘整时有效' },
  { id: 'ht_trendmode', title: '希尔伯特趋势模式', params: '', native: trendMode, outputs: ':趋势模式:count', note: '1 为趋势，0 为周期震荡' },
  { id: 'hp', title: 'Ehlers 高通滤波', aliases: 'swak_hp', params: 'n=20', native: native.ehlersFilter('hp'), outputs: ':HP:change', note: '去掉趋势，留下短周期波动' },
  { id: 'hp2', title: 'Ehlers 二阶高通滤波', aliases: 'swak_2php', params: 'n=20', native: native.ehlersFilter('2php'), outputs: ':HP2:change', note: '比一阶高通滤得更干净' },
  { id: 'bandpass', title: 'Ehlers 带通滤波', aliases: 'swak_bp', params: 'n=20 delta=0.1', native: native.ehlersFilter('bp'), outputs: ':BP:change', note: '只留下 n 日附近的周期成分' },
]);

export const PRICE = defineFactors('price', [
  { id: 'avgprice', title: '平均价', aliases: 'ohlc4', params: '', formula: 'ohlc4', outputs: ':AVGPRICE:price', note: '开高低收四价平均' },
  { id: 'medprice', title: '中间价', aliases: 'hl2', params: '', formula: 'hl2', outputs: ':MEDPRICE:price', note: '最高与最低的中点' },
  { id: 'typprice', title: '典型价', aliases: 'hlc3', params: '', formula: 'hlc3', outputs: ':TYPPRICE:price', note: '高低收三价平均' },
  { id: 'wclprice', title: '加权收盘价', aliases: 'hlcc4', params: '', formula: 'hlcc4', outputs: ':WCLPRICE:price', note: '收盘价权重加倍' },
  { id: 'ha', title: '平均K线', aliases: 'heikin_ashi heikinashi 平均k线', params: '', native: native.heikinAshi, outputs: 'open:HA开:price high:HA高:price low:HA低:price close:HA收:price', note: '平滑后的K线，看趋势用；不是真实成交价，不能当买卖价' },
]);
