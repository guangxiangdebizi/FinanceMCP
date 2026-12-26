import { defineFactors } from '../definition.js';
import { deepestFall } from '../natives.js';

/** Return, risk and the price-volume anomalies documented in the academic literature. */
export const RISK = defineFactors('risk', [
  { id: 'ret', title: '区间收益率', aliases: '收益率 动量因子 涨幅', params: 'n=20', formula: '100*pct(close,n)', outputs: ':RET{n}:percent', note: '近 n 日涨跌幅；作为因子时短期多反转，6 到 12 个月多延续' },
  { id: 'mom_skip', title: '跳月动量', aliases: '12-1动量 momentum_12_1', params: 'n=252 skip=21', formula: '100*(delay(close,skip)/delay(close,n)-1)', outputs: ':MOM_SKIP:percent', note: '过去 12 个月收益，去掉最近 1 个月（Jegadeesh 与 Titman 1993）' },
  { id: 'reversal', title: '短期反转', params: 'n=5', formula: '-100*pct(close,n)', outputs: ':REV{n}:percent', note: '近 n 日收益取负（Jegadeesh 1990）' },
  { id: 'high52', title: '距一年高点', aliases: '52周高点 52w_high year_high', params: 'n=252', formula: 'close/ts_max(high,n)', outputs: ':距高点:ratio', note: '1 表示就在一年最高处（George 与 Hwang 2004）' },
  { id: 'overnight', title: '隔夜收益', params: 'n=20', formula: '100*sum(open/delay(close,1)-1,n)', outputs: ':隔夜收益:percent', note: 'n 日里开盘相对昨收的涨跌之和' },
  { id: 'intraday', title: '日内收益', params: 'n=20', formula: '100*sum(close/open-1,n)', outputs: ':日内收益:percent', note: 'n 日里收盘相对开盘的涨跌之和' },
  { id: 'max_ret', title: '最大单日涨幅', aliases: '彩票因子 max因子', params: 'n=20', formula: '100*ts_max(returns,n)', outputs: ':MAX:percent', note: '近 n 日最大单日涨幅，越高后续平均收益越低（Bali 2011）' },
  { id: 'ret_skew', title: '收益偏度', params: 'n=60', formula: 'skew(returns,n)', outputs: ':收益偏度:ratio', note: '正值为偶有大涨，负值为偶有大跌' },
  { id: 'ret_kurt', title: '收益峰度', params: 'n=60', formula: 'kurt(returns,n)', outputs: ':收益峰度:ratio', note: '越大极端涨跌越多' },
  { id: 'downside_vol', title: '下行波动率', params: 'n=60', formula: '100*sqrt(mean(min(returns,0)^2,n)*year)', outputs: ':下行波动:percent', note: '只计下跌日的波动，已年化' },
  { id: 'sharpe', title: '夏普比率', aliases: 'sharpe_ratio', params: 'n=60 rf=0.0', formula: '(mean(returns,n)-rf/100/year)/std(returns,n)*sqrt(year)', outputs: ':SHARPE:ratio', note: '年化超额收益 ÷ 年化波动；rf 是年化无风险利率，单位 %' },
  { id: 'sortino', title: '索提诺比率', aliases: 'sortino_ratio', params: 'n=60 rf=0.0', formula: 'x := returns-rf/100/year; mean(x,n)/sqrt(mean(min(x,0)^2,n))*sqrt(year)', outputs: ':SORTINO:ratio', note: '只把下跌算作风险的夏普比率' },
  { id: 'max_drawdown', title: '最大回撤', aliases: 'mdd maxdd 回撤', params: 'n=250', native: deepestFall, outputs: ':最大回撤:percent', note: 'n 日内从高点到其后低点的最大跌幅，按收盘价' },
  { id: 'drawdown', title: '当前回撤', params: 'n=250', formula: '100*(close/ts_max(close,n)-1)', outputs: ':当前回撤:percent', note: '离 n 日最高收盘价还差百分之几' },
  { id: 'calmar', title: '卡玛比率', aliases: 'calmar_ratio', params: 'n=250', formula: '((close/delay(close,n))^(year/n)-1)/(-max_drawdown(n+1)/100)', outputs: ':CALMAR:ratio', note: '年化收益 ÷ 最大回撤' },
  { id: 'var95', title: '历史风险价值', aliases: 'var 在险价值 value_at_risk', params: 'n=250', formula: '-100*quantile(returns,n,0.05)', outputs: ':VaR95:percent', note: '过去 n 日里，95% 的日子单日亏损不超过这个数' },
  { id: 'gain_loss', title: '盈亏比', params: 'n=60', formula: 'u := sum(max(returns,0),n)/count(returns>0,n); d := -sum(min(returns,0),n)/count(returns<0,n); u/d', outputs: ':盈亏比:ratio', note: '平均上涨日涨幅 ÷ 平均下跌日跌幅' },
  { id: 'roll_spread', title: 'Roll 隐含价差', params: 'n=20', formula: 'c := cov(delta(close,1),delay(delta(close,1),1),n); 200*sqrt(max(-c,0))/close', outputs: ':ROLL价差:percent', note: '由价格变动的负自相关推算的买卖价差（Roll 1984），协方差为正时记 0' },
  { id: 'corwin_schultz', title: 'Corwin-Schultz 价差', params: 'n=20', formula: 'b := log(high/low)^2+delay(log(high/low)^2,1); g := log(max(high,delay(high,1))/min(low,delay(low,1)))^2; q := 3-2*sqrt(2); a := (sqrt(2*b)-sqrt(b))/q-sqrt(g/q); 100*mean(max(2*(exp(a)-1)/(1+exp(a)),0),n)', outputs: ':CS价差:percent', note: '由最高最低价推算的买卖价差，单日为负时记 0（2012）' },
  { id: 'beta', title: '贝塔系数', aliases: '贝塔', params: 'n=250', formula: 'regbeta(returns,pct(index_close,1),n)', outputs: ':BETA:ratio', note: '相对基准指数的敏感度，需要基准指数' },
  { id: 'ivol', title: '特质波动率', aliases: 'idiosyncratic_volatility', params: 'n=60', formula: 'm := pct(index_close,1); 100*std(returns,n)*sqrt(max(1-corr(returns,m,n)^2,0))*sqrt(year)', outputs: ':特质波动:percent', note: '基准指数解释不了的那部分波动，已年化，需要基准指数（Ang 等 2006）' },
  { id: 'size', title: '市值因子', aliases: '规模 市值', formula: 'log(cap)', outputs: ':LN市值:number', note: '总市值取对数，需要数据源提供市值（Fama 与 French 1993）' },
  { id: 'ep', title: '盈利收益率', formula: '1/pe_ttm', outputs: ':EP:ratio', note: '市盈率（TTM）的倒数，亏损时没有值' },
  { id: 'bp', title: '账面市值比', formula: '1/pb', outputs: ':BP:ratio', note: '市净率的倒数，越大越便宜' },
  { id: 'sp', title: '营收市值比', formula: '1/ps_ttm', outputs: ':SP:ratio', note: '市销率（TTM）的倒数' },
  { id: 'dp', title: '股息率', formula: 'dv_ttm', outputs: ':股息率:percent', note: '近 12 个月股息率' },
]);
