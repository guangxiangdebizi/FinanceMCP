import { defineFactors } from '../definition.js';
import { klingerForce } from '../natives.js';

/** Price together with the volume behind it. */
export const VOLUME = defineFactors('volume', [
  { id: 'vma', title: '成交量均线', aliases: 'volma 均量线 量均线 volume_ma volume_moving_average 均量', params: 'n=5', formula: 'mean(volume,n)', outputs: ':VMA{n}:volume', note: 'n 日平均成交量' },
  { id: 'rvol', title: '相对成交量', aliases: '放量倍数 相对量 relative_volume', params: 'n=20', formula: 'volume/mean(delay(volume,1),n)', outputs: ':RVOL:ratio', note: '今天成交量是之前 n 日平均的几倍' },
  { id: 'obv', title: '能量潮', aliases: '平衡交易量 on_balance_volume', params: '', formula: 'cumsum(sign(delta(close,1))*volume)', outputs: ':OBV:volume', note: '涨日加量，跌日减量；和价格方向背离时留意' },
  { id: 'ad', title: '累积派发线', aliases: 'adl 集散量 accumulation_distribution', params: '', formula: 'cumsum(safediv(2*close-low-high,high-low,0)*volume)', outputs: ':AD:volume', note: '收盘越靠近最高价，加的量越多（Chaikin）' },
  { id: 'adosc', title: '蔡金振荡', aliases: 'cho 佳庆指标 chaikin_oscillator', params: 'fast=3 slow=10', check: { test: ([a, b]) => a < b, message: '的快线周期要小于慢线周期' }, settles: true, formula: 'line := cumsum(safediv(2*close-low-high,high-low,0)*volume); ema(line,fast)-ema(line,slow)', outputs: ':ADOSC:volume', note: '累积派发线的快慢均线之差，上穿 0 轴偏多' },
  { id: 'cmf', title: '蔡金资金流', aliases: 'chaikin_money_flow', params: 'n=20', formula: 'sum(safediv(2*close-low-high,high-low,0)*volume,n)/sum(volume,n)', outputs: ':CMF:ratio', note: '范围 ±1，>0.05 资金偏流入，<-0.05 偏流出；由价量推算，不是真实资金流' },
  { id: 'mfi', title: '资金流量指标', aliases: 'money_flow_index', params: 'n=14', formula: 'd := delta(hlc3,1); m := hlc3*volume; u := sum(d>0 ? m : 0,n); v := sum(d<0 ? m : 0,n); safediv(100*u,u+v,50)', outputs: ':MFI:score', note: '带成交量的 RSI，>80 超买，<20 超卖' },
  { id: 'efi', title: '艾尔德强力指数', aliases: 'force_index 强力指数 elder_force_index', params: 'n=13', formula: 'ema(delta(close,1)*volume,n)', outputs: ':EFI:number', note: '涨跌 × 成交量，再平滑（Elder 1993）' },
  { id: 'emv', title: '简易波动', params: 'n=14 m=9', formula: 'v := mean(volume,n)/volume; mid := 100*delta(high+low,1)/(high+low); emv: mean(mid*v*(high-low)/mean(high-low,n),n); ma: mean(emv,m)', outputs: 'emv:EMV:number ma:EMV_MA:number', note: '通达信口径；数值大表示少量成交就能推动价格' },
  { id: 'eom', title: '简易波动（Arms 原始口径）', aliases: 'ease_of_movement', params: 'n=14 divisor=10000.0', formula: 'mean(safediv(delta(hl2,1)*(high-low)*divisor,volume,0),n)', outputs: ':EOM:number', note: '数值大小取决于 divisor，只看正负和趋势' },
  { id: 'kvo', title: '克林格成交量摆动', aliases: 'klinger klinger_oscillator klinger_volume_oscillator', params: 'fast=34 slow=55 signal=13', formula: 'f := klinger_force; kvo: ema(f,fast)-ema(f,slow); s: ema(kvo,signal)', outputs: 'kvo:KVO:number s:KVO_信号:number', note: '上穿信号线偏多（Klinger 1997）' },
  { id: 'klinger_force', title: '克林格量能', native: klingerForce, outputs: ':KF:number', note: 'KVO 的中间量：按趋势方向给成交量加正负号' },
  { id: 'nvi', title: '负成交量指标', aliases: 'negative_volume_index', params: '', formula: '1000*cumprod(volume<delay(volume,1) ? close/delay(close,1) : 1)', outputs: ':NVI:number', note: '只累计缩量日的涨跌，从 1000 起；看趋势不看数值' },
  { id: 'pvi', title: '正成交量指标', aliases: 'positive_volume_index', params: '', formula: '1000*cumprod(volume>delay(volume,1) ? close/delay(close,1) : 1)', outputs: ':PVI:number', note: '只累计放量日的涨跌，从 1000 起；看趋势不看数值' },
  { id: 'pvt', title: '价量趋势', aliases: 'price_volume_trend', params: '', formula: 'cumsum(pct(close,1)*volume)', outputs: ':PVT:volume', note: '按涨跌幅给成交量加权后累加' },
  { id: 'wvad', title: '威廉变异离散量', params: 'n=24 m=6', formula: 'wvad: 0.0001*sum(safediv(close-open,high-low,0)*volume,n); ma: mean(wvad,m)', outputs: 'wvad:WVAD:number ma:WVAD_MA:number', note: '通达信口径（除以一万）；由负转正偏多' },
  { id: 'wad', title: '威廉多空力度线', params: '', formula: 'c1 := delay(close,1); cumsum(close>c1 ? close-min(low,c1) : close<c1 ? close-max(high,c1) : 0)', outputs: ':WAD:change', note: '不用成交量的累积派发，与价格背离时留意' },
  { id: 'vr', title: '成交量变异率', aliases: '容量比率', params: 'n=26', formula: 'c1 := delay(close,1); u := sum(close>c1 ? volume : 0,n); d := sum(close<c1 ? volume : 0,n); e := sum(close==c1 ? volume : 0,n); 100*(2*u+e)/(2*d+e)', outputs: ':VR:score', note: '100 附近均衡，>450 过热，<40 过冷' },
  { id: 'pvo', title: '百分比成交量振荡', aliases: 'percentage_volume_oscillator', params: 'fast=12 slow=26 signal=9', formula: 'pvo: 100*(ema(volume,fast)/ema(volume,slow)-1); s: ema(pvo,signal); hist: pvo-s', outputs: 'pvo:PVO:percent s:PVO_信号:percent hist:PVO_柱:percent', note: '成交量版的 PPO，>0 表示量在放大' },
  { id: 'vosc', title: '成交量震荡', aliases: 'volume_oscillator', params: 'n1=12 n2=26', formula: '100*(mean(volume,n1)/mean(volume,n2)-1)', outputs: ':VOSC:percent', note: '短期均量比长期均量高百分之几' },
  { id: 'vroc', title: '量变动率', aliases: 'volume_rate_of_change', params: 'n=12', formula: '100*pct(volume,n)', outputs: ':VROC:percent', note: '成交量比 n 日前变化百分之几' },
  { id: 'vrsi', title: '量相对强弱', params: 'n=14', formula: 'rsi(volume,n)', outputs: ':VRSI:score', note: '对成交量算 RSI' },
  { id: 'vmacd', title: '量指数平滑异同', params: 'fast=12 slow=26 signal=9', formula: 'dif: ema(volume,fast)-ema(volume,slow); dea: ema(dif,signal); macd: 2*(dif-dea)', outputs: 'dif:VMACD_DIF:volume dea:VMACD_DEA:volume macd:VMACD:volume', note: '对成交量算 MACD' },
  { id: 'marketfi', title: '市场促进指数', aliases: 'bw_mfi market_facilitation_index', params: '', formula: '(high-low)/volume', outputs: ':MARKETFI:number', note: '单位成交量推动的振幅（Bill Williams）' },
  { id: 'pv_corr', title: '量价相关', aliases: '量价相关性', params: 'n=20', formula: 'corr(close,volume,n)', outputs: ':量价相关:ratio', note: '正值为价涨量增，负值为量价背离' },
  { id: 'amihud', title: '非流动性因子', aliases: 'illiq 非流动性', params: 'n=20', formula: '100000000*mean(abs(returns)/amount,n)', outputs: ':ILLIQ:number', note: '每成交 1 亿元（或 1 亿计价货币）价格变动多少，越大越不流动（Amihud 2002）' },
  { id: 'dollar_volume', title: '日均成交额', aliases: '成交额均值', params: 'n=20', formula: 'mean(amount,n)', outputs: ':成交额均值:amount', note: 'n 日平均成交额' },
  { id: 'turnover_ma', title: '平均换手率', params: 'n=20', formula: 'mean(turnover,n)', outputs: ':换手率均值:percent', note: 'n 日平均换手率，需要数据源提供换手率' },
]);
