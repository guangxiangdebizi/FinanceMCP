"""Writes test/fixtures/factors.json: what independent programs compute for the indicators and alphas of src/factors.

    pip install TA-Lib==0.8.4 MyTT==2.9.3 qweave==0.6.2 numpy pandas polars
    python scripts/reference/factors.py

The prices are invented. test/helpers/market.mjs builds the same ones, bit for bit, so that the fixture only holds results:
the last three bars of every indicator, and the last day of every alpha for all stocks.

Left out because the definitions differ on purpose; docs/calculation-methods.md says how:
Ichimoku and Alligator (TA-Lib does not shift the lines), DPO, ALMA, Keltner (TradingView's definition here), and the alphas
in which qweave repeats a misprint of the report, counts ts_argmax from the oldest day, or has no value for a flat window.
Prices in whole cents often tie. Where the rounding of 0.1 + 0.2 would break the tie, src/factors sees equal values and qweave
does not, so these are left out too: WorldQuant 35 and 66, Guotai Junan 49, 50, 51, 87, 103, 117, 133 and 186.
"""
import contextlib
import io
import json
import warnings
from pathlib import Path

import MyTT
import numpy as np
import pandas as pd
import polars as pl
import qweave
import talib

warnings.filterwarnings("ignore")
TARGET = Path(__file__).parents[2] / "test" / "fixtures" / "factors.json"
LAST = 3


def generator(seed):
    """Park and Miller's generator. All products stay below 2**53, so Python and JavaScript agree."""
    state = seed
    while True:
        state = state * 48271 % 2147483647
        yield state / 2147483647


def cents(value):
    return np.floor(value * 100 + 0.5) / 100


def invented(seed, length, price=50.0):
    """Daily bars rounded to cents, so that equal closes and flat days occur as in real trading."""
    random = generator(seed)
    draw = lambda: next(random)
    rows = []
    for _ in range(length):
        opened = cents(price * (1 + (draw() - 0.5) * 0.012))
        close = cents(opened * (1 + (draw() + draw() + draw() - 1.5) * 0.036))
        high = cents(max(opened, close) * (1 + draw() * 0.008))
        low = cents(min(opened, close) * (1 - draw() * 0.008))
        volume = np.floor(1000 + draw() * 9000) * 100
        rows.append((opened, high, low, close, volume, np.floor(volume * (opened + high + low + close) / 4)))
        price = close
    return dict(zip(("open", "high", "low", "close", "volume", "amount"), (np.array(column, dtype=float) for column in zip(*rows))))


SERIES = invented(20261226, 900)
FRAME = pd.DataFrame(SERIES)
expected = {}
charting = {}  # MyTT rounds to three decimals
results = expected
data = SERIES


def check(name, compute, scale=1.0, *_):
    """Records what the other program says about the formula `name` of our own language."""
    values = np.asarray(compute(data), dtype=float)[-LAST:] * scale
    assert np.isfinite(values).all(), name
    results[name] = [float(f"{value:.12g}") for value in values]


# ---- TA-Lib ----
check('ma(20)', lambda d: talib.SMA(d['close'], 20))
check('ema(20)', lambda d: talib.EMA(d['close'], 20))
check('wma(20)', lambda d: talib.WMA(d['close'], 20))
check('rma(14)', lambda d: talib.RMA(d['close'], 14))
check('dema(20)', lambda d: talib.DEMA(d['close'], 20))
check('tema(20)', lambda d: talib.TEMA(d['close'], 20))
check('trima(20)', lambda d: talib.TRIMA(d['close'], 20))
check('trima(21)', lambda d: talib.TRIMA(d['close'], 21))
check('t3(5,0.7)', lambda d: talib.T3(d['close'], 5, 0.7))
check('kama(10)', lambda d: talib.KAMA(d['close'], 10))
check('hma(20)', lambda d: talib.HMA(d['close'], 20))
check('hma(9)', lambda d: talib.HMA(d['close'], 9))
check('zlema(20)', lambda d: talib.ZLEMA(d['close'], 20))
check('zlema(21)', lambda d: talib.ZLEMA(d['close'], 21))
check('vwma(20)', lambda d: talib.VWMA(d['close'], d['volume'], 20))
check('vidya(12,9)', lambda d: talib.VIDYA(d['close'], 12, 9))
check('frama(16)', lambda d: talib.FRAMA(d['high'], d['low'], 16))
check('mcgd(14)', lambda d: talib.MCGD(d['close'], 14))
check('mama(0.5,0.05).mama', lambda d: talib.MAMA(d['close'], 0.5, 0.05)[0])
check('mama(0.5,0.05).fama', lambda d: talib.MAMA(d['close'], 0.5, 0.05)[1])
check('ht_trendline', lambda d: talib.HT_TRENDLINE(d['close']))
check('butter(20)', lambda d: talib.SWAK_BUTTER(d['close'], 20))
check('gauss(20)', lambda d: talib.SWAK_GAUSS(d['close'], 20))
check('linreg(14)', lambda d: talib.LINEARREG(d['close'], 14))
check('tsf(14)', lambda d: talib.TSF(d['close'], 14))
check('midpoint(14)', lambda d: talib.MIDPOINT(d['close'], 14))
check('midprice(14)', lambda d: talib.MIDPRICE(d['high'], d['low'], 14))
for i, k in enumerate(('up', 'middle', 'low')):
    check(f'boll(20,2).{k}', lambda d, i=i: talib.BBANDS(d['close'], 20, 2, 2)[i])
    check(f'donchian(20).{k}', lambda d, i=i: talib.DONCHIAN(d['high'], d['low'], 20)[i])
    check(f'env(20,10).{k}', lambda d, i=i: talib.MAENV(d['close'], 20, 10.0, 10.0)[i])
    check(f'accbands(20).{k}', lambda d, i=i: talib.ACCBANDS(d['high'], d['low'], d['close'], 20)[i])
    check(f'cpr.{k}', lambda d, i=i: talib.CPR(d['high'], d['low'], d['close'])[i])
check('sar(0.02,0.2).sar', lambda d: talib.SAR(d['high'], d['low'], 0.02, 0.2))
check('sarext.sar', lambda d: np.abs(talib.SAREXT(d['high'], d['low'])))
check('supertrend(10,3).value', lambda d: talib.SUPERTREND(d['high'], d['low'], d['close'], 10, 3.0)[0])
check('supertrend(10,3).trend', lambda d: talib.SUPERTREND(d['high'], d['low'], d['close'], 10, 3.0)[1])
check('ce(22,3).long', lambda d: talib.CE(d['high'], d['low'], d['close'], 22, 3.0)[0])
check('ce(22,3).short', lambda d: talib.CE(d['high'], d['low'], d['close'], 22, 3.0)[1])
check('cksp(10,1,9).high_stop', lambda d: talib.CKSP(d['high'], d['low'], d['close'], 10, 1.0, 9)[0])
check('cksp(10,1,9).low_stop', lambda d: talib.CKSP(d['high'], d['low'], d['close'], 10, 1.0, 9)[1])
check('macd(12,26,9).dif', lambda d: talib.MACD(d['close'])[0])
check('macd(12,26,9).dea', lambda d: talib.MACD(d['close'])[1])
check('macd(12,26,9).macd', lambda d: talib.MACD(d['close'])[2], 2.0)
check('macdfix(9).dif', lambda d: talib.MACDFIX(d['close'], 9)[0])
check('macdfix(9).dea', lambda d: talib.MACDFIX(d['close'], 9)[1])
check('macdv.v', lambda d: talib.MACDV(d['high'], d['low'], d['close'])[0])
check('macdv.s', lambda d: talib.MACDV(d['high'], d['low'], d['close'])[1])
check('apo(12,26)', lambda d: talib.APO(d['close'], 12, 26, 1))
check('ppo(12,26).ppo', lambda d: talib.PPO(d['close'], 12, 26, 1))
check('rsi(14)', lambda d: talib.RSI(d['close'], 14))
check('stochrsi(14,5,1,3).fast', lambda d: talib.STOCHRSI(d['close'], 14, 5, 3)[0])
check('stochrsi(14,5,1,3).slow', lambda d: talib.STOCHRSI(d['close'], 14, 5, 3)[1])
check('crsi(3,2,100)', lambda d: talib.CRSI(d['close'], 3, 2, 100))
for i, k in enumerate(('kv', 'dv', 'jv')):
    check(f'kdj(9,3,3).{k}', lambda d, i=i: talib.KDJ(d['high'], d['low'], d['close'])[i])
check('stoch(5,3,3).kv', lambda d: talib.STOCH(d['high'], d['low'], d['close'], 5, 3, 0, 3, 0)[0])
check('stoch(5,3,3).dv', lambda d: talib.STOCH(d['high'], d['low'], d['close'], 5, 3, 0, 3, 0)[1])
check('stochf(5,3).kv', lambda d: talib.STOCHF(d['high'], d['low'], d['close'], 5, 3, 0)[0])
check('willr(14)', lambda d: talib.WILLR(d['high'], d['low'], d['close'], 14))
check('cci(14)', lambda d: talib.CCI(d['high'], d['low'], d['close'], 14))
check('cmo(14)', lambda d: talib.CMOU(d['close'], 14))
check('cmos(14)', lambda d: talib.CMO(d['close'], 14))
check('mom(10)', lambda d: talib.MOM(d['close'], 10))
check('roc(12)', lambda d: talib.ROC(d['close'], 12))
check('rocp(10)', lambda d: talib.ROCP(d['close'], 10))
check('rocr(10)', lambda d: talib.ROCR(d['close'], 10))
check('rocr100(10)', lambda d: talib.ROCR100(d['close'], 10))
check('trix(12).trix', lambda d: talib.TRIX(d['close'], 12))
check('tsi(25,13)', lambda d: talib.TSI(d['close'], 25, 13))
check('ultosc(7,14,28)', lambda d: talib.ULTOSC(d['high'], d['low'], d['close']))
check('ao(5,34)', lambda d: talib.AO(d['high'], d['low']))
check('ac(5,34,5)', lambda d: talib.AC(d['high'], d['low']))
check('aroon(14).up', lambda d: talib.AROON(d['high'], d['low'], 14)[1])
check('aroon(14).down', lambda d: talib.AROON(d['high'], d['low'], 14)[0])
check('aroon(14).osc', lambda d: talib.AROONOSC(d['high'], d['low'], 14))
check('bop', lambda d: talib.BOP(d['open'], d['high'], d['low'], d['close']))
check('adx(14).adx', lambda d: talib.ADX(d['high'], d['low'], d['close'], 14))
check('adx(14).plus', lambda d: talib.PLUS_DI(d['high'], d['low'], d['close'], 14))
check('adx(14).minus', lambda d: talib.MINUS_DI(d['high'], d['low'], d['close'], 14))
check('adxr(14)', lambda d: talib.ADXR(d['high'], d['low'], d['close'], 14))
check('dx(14)', lambda d: talib.DX(d['high'], d['low'], d['close'], 14))
check('dm(14).plus', lambda d: talib.PLUS_DM(d['high'], d['low'], 14))
check('dm(14).minus', lambda d: talib.MINUS_DM(d['high'], d['low'], 14))
check('vortex(14).plus', lambda d: talib.VORTEX(d['high'], d['low'], d['close'], 14)[0])
check('vortex(14).minus', lambda d: talib.VORTEX(d['high'], d['low'], d['close'], 14)[1])
check('vhf(28)', lambda d: talib.VHF(d['close'], 28))
check('er(10)', lambda d: talib.ER(d['close'], 10))
check('chop(14)', lambda d: talib.CHOP(d['high'], d['low'], d['close'], 14))
check('cti(20)', lambda d: talib.CTI(d['close'], 20))
check('psy(12)', lambda d: talib.PSY(d['close'], 12))
check('coppock(14,11,10)', lambda d: talib.COPPOCK(d['close'], 10, 11, 14))
check('kst.kst', lambda d: talib.KST(d['close'])[0])
check('kst.signal', lambda d: talib.KST(d['close'])[1])
check('smi(13,25,2,9).smi', lambda d: talib.SMI(d['high'], d['low'], d['close'])[0])
check('smi(13,25,2,9).signal', lambda d: talib.SMI(d['high'], d['low'], d['close'])[1])
check('fisher(10).fisher', lambda d: talib.FISHER(d['high'], d['low'], 10)[0])
check('fisher(10).trigger', lambda d: talib.FISHER(d['high'], d['low'], 10)[1])
check('stc(23,50,10)', lambda d: talib.STC(d['close']))
check('pso(8,5)', lambda d: talib.PSO(d['high'], d['low'], d['close'], 8, 5))
check('qstick(10)', lambda d: talib.QSTICK(d['open'], d['close'], 10))
check('imi(14)', lambda d: talib.IMI(d['open'], d['close'], 14))
check('ibs', lambda d: talib.IBS(d['high'], d['low'], d['close']))
check('eri(13).bull', lambda d: talib.ERI(d['high'], d['low'], d['close'], 13)[0])
check('eri(13).bear', lambda d: talib.ERI(d['high'], d['low'], d['close'], 13)[1])
check('dosc', lambda d: talib.DOSC(d['close']))
check('fosc(5)', lambda d: talib.FOSC(d['close'], 5))
check('cg(10)', lambda d: talib.CG(d['close'], 10))
check('wavetrend.wt1', lambda d: talib.WAVETREND(d['high'], d['low'], d['close'])[0])
check('wavetrend.wt2', lambda d: talib.WAVETREND(d['high'], d['low'], d['close'])[1])
check('squeeze.mom', lambda d: talib.SQZMOM(d['high'], d['low'], d['close'])[0])
check('si(3)', lambda d: talib.SI(d['open'], d['high'], d['low'], d['close'], 3.0))
check('delta(asi_wilder(3),1)', lambda d: np.append(np.nan, np.diff(talib.ASI(d['open'], d['high'], d['low'], d['close'], 3.0))))
check('tr', lambda d: talib.TRANGE(d['high'], d['low'], d['close']))
check('atr(14)', lambda d: talib.ATR(d['high'], d['low'], d['close'], 14))
check('natr(14)', lambda d: talib.NATR(d['high'], d['low'], d['close'], 14))
check('adr(14)', lambda d: talib.ADR(d['high'], d['low'], 14))
check('stddev(20)', lambda d: talib.STDDEV(d['close'], 20))
check('variance(20)', lambda d: talib.VAR(d['close'], 20))
check('bbw(20,2)', lambda d: talib.BBW(d['close'], 20))
check('percentb(20,2)', lambda d: talib.PERCENTB(d['close'], 20))
check('mass(9,25)', lambda d: talib.MASSI(d['high'], d['low'], 9, 25))
check('cvi(10,10)', lambda d: talib.CVI(d['high'], d['low'], 10, 10))
check('rvi(14,10)', lambda d: talib.RVI(d['close'], 14, 10))
check('ulcer(14)', lambda d: talib.ULCER_ROLL(d['close'], 14))
check('delta(ad,1)', lambda d: np.append(np.nan, np.diff(talib.AD(d['high'], d['low'], d['close'], d['volume']))))
check('adosc(3,10)', lambda d: talib.ADOSC(d['high'], d['low'], d['close'], d['volume'], 3, 10))
check('cmf(20)', lambda d: talib.CMF(d['high'], d['low'], d['close'], d['volume'], 20))
check('mfi(14)', lambda d: talib.MFI(d['high'], d['low'], d['close'], d['volume'], 14))
check('efi(13)', lambda d: talib.EFI(d['close'], d['volume'], 13))
check('eom(14,10000)', lambda d: talib.EMV(d['high'], d['low'], d['volume'], 14, 10000.0))
check('kvo.kvo', lambda d: talib.KVO(d['high'], d['low'], d['close'], d['volume'])[0])
check('kvo.s', lambda d: talib.KVO(d['high'], d['low'], d['close'], d['volume'])[1])
check('pct(nvi,1)', lambda d: (lambda x: np.append(np.nan, x[1:] / x[:-1] - 1))(talib.NVI(d['close'], d['volume'])))
check('pct(pvi,1)', lambda d: (lambda x: np.append(np.nan, x[1:] / x[:-1] - 1))(talib.PVI(d['close'], d['volume'])))
check('delta(obv,1)', lambda d: np.append(np.nan, np.diff(talib.OBV(d['close'], d['volume']))))
check('delta(pvt,1)', lambda d: np.append(np.nan, np.diff(talib.PVT(d['close'], d['volume']))))
check('delta(wad,1)', lambda d: np.append(np.nan, np.diff(talib.WAD(d['high'], d['low'], d['close']))))
check('pvo(12,26).pvo', lambda d: talib.PVO(d['volume'], 12, 26, 1))
check('rvol(20)', lambda d: talib.RVOL(d['volume'], 20))
check('marketfi', lambda d: talib.MARKETFI(d['high'], d['low'], d['volume']))
check('slope(14)', lambda d: talib.LINEARREG_SLOPE(d['close'], 14))
check('linreg_angle(14)', lambda d: talib.LINEARREG_ANGLE(d['close'], 14))
check('intercept(14)', lambda d: talib.LINEARREG_INTERCEPT(d['close'], 14))
check('median(30)', lambda d: talib.MEDIAN(d['close'], 30))
check('percentrank(100)', lambda d: talib.PERCENTRANK(d['close'], 100))
check('skew(30)', lambda d: talib.SKEW(d['close'], 30))
check('kurt(30)', lambda d: talib.KURTOSIS(d['close'], 30))
check('avgdev(14)', lambda d: talib.AVGDEV(d['close'], 14))
check('corr(high,low,30)', lambda d: talib.CORREL(d['high'], d['low'], 30))
check('sharpe(20,0)', lambda d: talib.SHARPE(d['close'], 20, 0.0, 252.0))
check('sortino(20,0)', lambda d: talib.SORTINO(d['close'], 20, 0.0, 252.0))
check('ht_dcperiod', lambda d: talib.HT_DCPERIOD(d['close']))
check('ht_dcphase', lambda d: talib.HT_DCPHASE(d['close']))
check('ht_phasor.inphase', lambda d: talib.HT_PHASOR(d['close'])[0])
check('ht_phasor.quadrature', lambda d: talib.HT_PHASOR(d['close'])[1])
check('ht_sine.sine', lambda d: talib.HT_SINE(d['close'])[0])
check('ht_sine.lead', lambda d: talib.HT_SINE(d['close'])[1])
check('ht_trendmode', lambda d: talib.HT_TRENDMODE(d['close']).astype(float))
check('hp(20)', lambda d: talib.SWAK_HP(d['close'], 20))
check('hp2(20)', lambda d: talib.SWAK_2PHP(d['close'], 20))
check('bandpass(20,0.1)', lambda d: talib.SWAK_BP(d['close'], 20, 0.1))
check('avgprice', lambda d: talib.AVGPRICE(d['open'], d['high'], d['low'], d['close']))
check('medprice', lambda d: talib.MEDPRICE(d['high'], d['low']))
check('typprice', lambda d: talib.TYPPRICE(d['high'], d['low'], d['close']))
check('wclprice', lambda d: talib.WCLPRICE(d['high'], d['low'], d['close']))
for i, k in enumerate(('open', 'high', 'low', 'close')):
    check(f'ha.{k}', lambda d, i=i: talib.HA(d['open'], d['high'], d['low'], d['close'])[i])

# ---- pandas: what no library covers, written out ----
data = FRAME
def ret(d):
    return d.close.pct_change()


def yz(d, n=20):
    o = np.log(d.open / d.close.shift())
    c = np.log(d.close / d.open)
    rs = (np.log(d.high / d.close) * np.log(d.high / d.open) + np.log(d.low / d.close) * np.log(d.low / d.open)).rolling(n).mean()
    k = 0.34 / (1.34 + (n + 1) / (n - 1))
    return 100 * np.sqrt((o.rolling(n).var() + k * c.rolling(n).var() + (1 - k) * rs) * 252)


check('hv(20)', lambda d: 100 * np.log(d.close / d.close.shift()).rolling(20).std() * 252 ** 0.5)
check('parkinson(20)', lambda d: 100 * np.sqrt((np.log(d.high / d.low) ** 2).rolling(20).mean() / (4 * np.log(2)) * 252))
check('garman_klass(20)', lambda d: 100 * np.sqrt((0.5 * np.log(d.high / d.low) ** 2 - (2 * np.log(2) - 1) * np.log(d.close / d.open) ** 2).rolling(20).mean() * 252))
check('yang_zhang(20)', yz)
check('ret(20)', lambda d: 100 * d.close.pct_change(20))
check('mom_skip(252,21)', lambda d: 100 * (d.close.shift(21) / d.close.shift(252) - 1))
check('high52(252)', lambda d: d.close / d.high.rolling(252).max())
check('overnight(20)', lambda d: 100 * (d.open / d.close.shift() - 1).rolling(20).sum())
check('intraday(20)', lambda d: 100 * (d.close / d.open - 1).rolling(20).sum())
check('max_ret(20)', lambda d: 100 * ret(d).rolling(20).max())
check('ret_skew(60)', lambda d: ret(d).rolling(60).skew())
check('ret_kurt(60)', lambda d: ret(d).rolling(60).kurt())
check('sharpe(60,3)', lambda d: (ret(d).rolling(60).mean() - 0.03 / 252) / ret(d).rolling(60).std() * 252 ** 0.5)
check('max_drawdown(250)', lambda d: 100 * d.close.rolling(250).apply(lambda x: (x / np.maximum.accumulate(x) - 1).min(), raw=True))
check('drawdown(250)', lambda d: 100 * (d.close / d.close.rolling(250).max() - 1))
check('var95(250)', lambda d: -100 * ret(d).rolling(250).quantile(0.05))
check('calmar(250)', lambda d: ((d.close / d.close.shift(250)) ** (252 / 250) - 1) / -d.close.rolling(251).apply(lambda x: (x / np.maximum.accumulate(x) - 1).min(), raw=True))
check('gain_loss(60)', lambda d: ret(d).rolling(60).apply(lambda x: x[x > 0].mean() / -x[x < 0].mean(), raw=True))
check('amihud(20)', lambda d: 100000000.0 * (ret(d).abs() / d.amount).rolling(20).mean())
check('downside_vol(60)', lambda d: 100 * np.sqrt((ret(d).clip(upper=0) ** 2).rolling(60).mean() * 252))


def roll(d, n=20):
    x = d.close.diff()
    c = x.rolling(n).cov(x.shift())
    return 200 * np.sqrt((-c).clip(lower=0)) / d.close


check('roll_spread(20)', roll)


def cs(d, n=20):
    b = np.log(d.high / d.low) ** 2
    b = b + b.shift()
    g = np.log(np.maximum(d.high, d.high.shift()) / np.minimum(d.low, d.low.shift())) ** 2
    q = 3 - 2 * 2 ** 0.5
    a = (np.sqrt(2 * b) - np.sqrt(b)) / q - np.sqrt(g / q)
    return 100 * (2 * (np.exp(a) - 1) / (1 + np.exp(a))).clip(lower=0).rolling(n).mean()


check('corwin_schultz(20)', cs)
check('autocorr(60,1)', lambda d: ret(d).rolling(60).corr(ret(d).shift()))
check('zscore(20)', lambda d: (d.close - d.close.rolling(20).mean()) / d.close.rolling(20).std())
check('pv_corr(20)', lambda d: d.close.rolling(20).corr(d.volume))
check('ene(10,11,9).ene', lambda d: d.close.rolling(10).mean() * 1.01)
check('swing(250)', lambda d: 100 * (d.close - d.low.rolling(250).min()) / (d.high.rolling(250).max() - d.low.rolling(250).min()))


def mike(d, n=10):
    t = (d.high + d.low + d.close) / 3
    h = d.high.rolling(n).max()
    l = d.low.rolling(n).min()
    return t + h - l


check('mike(10).mr', mike)
check('quantile(close,30,0.8)', lambda d: d.close.rolling(30).quantile(0.8))
check('rsquare(close,20)', lambda d: d.close.rolling(20).corr(pd.Series(np.arange(len(d)), index=d.index, dtype=float)) ** 2)
check('ts_rank(close,20)', lambda d: d.close.rolling(20).rank(pct=True))
check('idxmax(high,20)', lambda d: d.high.rolling(20).apply(np.argmax, raw=True) + 1)
check('product(close/delay(close,1),20)', lambda d: (1 + ret(d)).rolling(20).apply(np.prod, raw=True))
check('regbeta(returns,pct(volume,1),60)', lambda d: ret(d).rolling(60).cov(d.volume.pct_change()) / d.volume.pct_change().rolling(60).var())
check('kc(20,10,2).up', lambda d: d.close.ewm(span=20, adjust=False).mean() + 2 * pd.concat([d.high - d.low, (d.high - d.close.shift()).abs(), (d.low - d.close.shift()).abs()], axis=1).max(axis=1).ewm(alpha=1 / 10, adjust=False).mean())
check('barslast(close>delay(close,1))', lambda d: (lambda u: u.groupby(u.cumsum()).cumcount())((d.close > d.close.shift()).astype(int)))
check('updown', lambda d: (lambda s: s.groupby((s != s.shift()).cumsum()).cumcount().add(1) * s)(np.sign(d.close.diff().fillna(0))))

# ---- MyTT: the definitions of Chinese charting software ----
data, results = SERIES, charting
check('kdj(9,3,3).kv', lambda d: MyTT.KDJ(d['close'], d['high'], d['low'])[0])
check('kdj(9,3,3).jv', lambda d: MyTT.KDJ(d['close'], d['high'], d['low'])[2])
check('rsi(24)', lambda d: MyTT.RSI(d['close'], 24))
check('wr(10)', lambda d: MyTT.WR(d['close'], d['high'], d['low'], 10, 6)[0])
check('wr(6)', lambda d: MyTT.WR(d['close'], d['high'], d['low'], 10, 6)[1])
for i, n in enumerate((6, 12, 24)):
    check(f'bias({n})', lambda d, i=i: MyTT.BIAS(d['close'])[i])
check('psy(12)', lambda d: MyTT.PSY(d['close'])[0])
check('cci(14)', lambda d: MyTT.CCI(d['close'], d['high'], d['low']))
check('atrma(20)', lambda d: MyTT.ATR(d['close'], d['high'], d['low'], 20))
for i, k in enumerate(('pdi', 'mdi', 'adx', 'adxr')):
    check(f'dmi(14,6).{k}', lambda d, i=i: MyTT.DMI(d['close'], d['high'], d['low'])[i])
check('trix(12,20).trix', lambda d: MyTT.TRIX(d['close'])[0])
check('trix(12,20).ma', lambda d: MyTT.TRIX(d['close'])[1])
check('emv(14,9).emv', lambda d: MyTT.EMV(d['high'], d['low'], d['volume'])[0])
check('emv(14,9).ma', lambda d: MyTT.EMV(d['high'], d['low'], d['volume'])[1])
check('brar(26).ar', lambda d: MyTT.BRAR(d['open'], d['close'], d['high'], d['low'])[0])
check('brar(26).br', lambda d: MyTT.BRAR(d['open'], d['close'], d['high'], d['low'])[1])
check('dma(10,50,10).dif', lambda d: MyTT.DFMA(d['close'])[0])
check('dma(10,50,10).ama', lambda d: MyTT.DFMA(d['close'])[1])
check('mtm(12,6).mtm', lambda d: MyTT.MTM(d['close'])[0])
check('mtm(12,6).ma', lambda d: MyTT.MTM(d['close'])[1])
check('roc(12)', lambda d: MyTT.ROC(d['close'])[0])
check('delta(obv,1)', lambda d: np.append(np.nan, np.diff(MyTT.OBV(d['close'], d['volume']))), 10000.0)
check('dpo(20,10,6).dpo', lambda d: MyTT.DPO(d['close'])[0])
check('dpo(20,10,6).ma', lambda d: MyTT.DPO(d['close'])[1])
check('asi(26,10).asi', lambda d: MyTT.ASI(d['open'], d['close'], d['high'], d['low'])[0])
check('asi(26,10).ma', lambda d: MyTT.ASI(d['open'], d['close'], d['high'], d['low'])[1])


# ---- qweave: formulaic alphas over 12 stocks ----
STOCKS, DAYS = 12, 420
WORLDQUANT = """
    2 4 6 8 9 10 12 14 17 18 19 21 22 23 24 25 28 30 32 33 38 39 40 41 43 44 46 47 49 51 52 53 54 55 56 61 62 64 65
    71 77 83 86 95 99 101
""".split()
GUOTAI = """
    1 2 3 4 6 8 9 10 11 13 14 15 18 19 20 21 22 23 24 25 26 27 29 31 33 34 35 37 38 39 40 41 42 43 44 45 46 47 48 
    52 53 54 55 56 57 58 59 60 62 63 65 66 67 68 69 70 71 72 73 76 77 78 79 80 81 82 84 85 86 88 89 91 92 93
    94 95 96 97 98 100 102 104 106 108 109 110 111 112 114 116 118 122 123 124 125 126 127 128 129 132 134
    135 136 137 139 142 144 145 146 147 148 150 151 152 153 154 155 156 158 159 160 161 162 163 164 167 168 169 170
    171 172 173 174 175 176 177 178 180 185 187 188 189 191
""".split()


def panel():
    parts = []
    for stock in range(STOCKS):
        frame = pd.DataFrame(invented(1000 + stock, DAYS, 10.0 + 5 * stock))
        frame.insert(0, "asset", f"S{stock:02d}")
        frame.insert(1, "time", range(DAYS))
        parts.append(frame.assign(vwap=frame.amount / frame.volume, cap=1e8 * (stock + 1) * frame.close))
    frame = pd.concat(parts, ignore_index=True)
    for name in ("sector", "industry", "subindustry"):
        frame[name] = frame.asset
    index = frame.groupby("time").close.mean()
    for name in ("index_open", "index_close", "mkt", "smb", "hml"):
        frame[name] = frame.time.map(index)
    return frame


with contextlib.redirect_stdout(io.StringIO()):
    definitions = qweave.worldquant_alpha101({}) + qweave.gtja_alpha191({}) + qweave.qlib_alpha158({})
    computed = qweave.compute_alphas(pl.from_pandas(panel()), "asset", "time", definitions).to_pandas()
last_day = computed[computed.time == DAYS - 1].sort_values("asset")
rolling = [name for name in last_day.columns if name.rstrip("0123456789").isupper()]
alphas = {
    **{f"wq{number}": last_day[f"alpha{number}"] for number in WORLDQUANT},
    **{f"gtja{number}": last_day[f"gtja_alpha{int(number):03d}"] for number in GUOTAI},
    **{name: last_day[name] for name in rolling},
}
TARGET.write_text(json.dumps({
    "indicators": expected,
    "charting": charting,
    "alphas": {name: [float(f"{value:.10g}") if np.isfinite(value) else None for value in values] for name, values in alphas.items()},
}, separators=(",", ":")) + "\n", encoding="utf-8")
print(len(expected) + len(charting), "indicators,", len(alphas), "alphas")
