"""Writes test/fixtures/patterns.json: what TA-Lib 0.8.4 reports for its 61 candlestick patterns.

    pip install TA-Lib==0.8.4 numpy
    python scripts/reference/patterns.py          (a few minutes)

The prices are invented, not market data. There are three series:

- a random walk with gaps, small bodies and doji, which looks like ordinary trading;
- the sequences below, each once as it is written and then in distorted copies. Of these only the ones are kept that
  sit on an edge of their pattern, where one price moved by a tick or by a hair changes the answer in a way no
  earlier copy showed. Prices are multiples of 0.25, so what is equal on paper is equal in binary too, and "<" can
  be told from "<=";
- small candles after a huge one. TA-Lib's running totals keep the rounding error of the huge one for good, and it
  decides whenever a body equals the average.
"""
import json
import random
from collections import Counter
from fractions import Fraction
from pathlib import Path

import numpy as np
import talib
from talib import abstract

TARGET = Path(__file__).parents[2] / "test" / "fixtures" / "patterns.json"
PATTERNS = talib.get_function_groups()["Pattern Recognition"]

# Candles as (open, close, upper shadow, lower shadow), in ticks above the close before the sequence. A pattern may
# have several forms, told apart by the words after the comma; some of them miss a single condition that distorted
# copies hardly ever miss alone. Patterns that are not listed are common enough in ordinary trading.
SEQUENCES = {
    "CDL2CROWS": [(0, 20, 2, 2), (26, 23, 1, 1), (25, 10, 1, 1)],
    "CDL3BLACKCROWS": [(0, 8, 3, 2), (10, -6, 2, 0), (0, -16, 1, 1), (-8, -26, 1, 0)],
    "CDL3BLACKCROWS, after a gap": [(0, 8, 2, 2), (22, 10, 2, 0), (16, 0, 1, 1), (6, -10, 1, 0)],
    "CDL3STARSINSOUTH": [(0, -18, 2, 24), (-14, -24, 2, 12), (-22, -26, 0, 0)],
    "CDL3STARSINSOUTH, short first": [(0, -3, 2, 24), (-2, -4, 2, 12), (-6, -8, 0, 0)],
    "CDL3STARSINSOUTH, white first": [(-36, -18, 20, 19), (-14, -24, 2, 12), (-22, -26, 0, 0)],
    "CDL3STARSINSOUTH, second opens at the close": [(0, -18, 2, 24), (-18, -24, 6, 12), (-22, -26, 0, 0)],
    "CDL3STARSINSOUTH, second opens at the high": [(0, -18, 2, 24), (2, -10, 0, 14), (-18, -22, 0, 0)],
    "CDL3STARSINSOUTH, second opens above the high": [(0, -18, 2, 24), (3, -9, 0, 15), (-18, -22, 0, 0)],
    "CDL3STARSINSOUTH, second stays above the close": [(0, -18, 2, 24), (-2, -12, 1, 6), (-6, -10, 0, 0)],
    "CDL3STARSINSOUTH, third as high as second": [(0, -18, 2, 24), (-14, -24, 2, 12), (-12, -16, 0, 0)],
    "CDL3WHITESOLDIERS": [(0, 12, 0, 2), (8, 22, 1, 2), (18, 32, 0, 2)],
    "CDL3WHITESOLDIERS, small first": [(0, 2, 0, 2), (3, 16, 0, 2), (12, 28, 1, 2)],
    "CDL3WHITESOLDIERS, long second": [(0, 12, 0, 2), (8, 36, 1, 2), (30, 47, 0, 2)],
    "CDLADVANCEBLOCK": [(0, 20, 1, 2), (14, 27, 3, 2), (24, 31, 12, 2)],
    "CDLADVANCEBLOCK, second far smaller": [(0, 30, 1, 2), (24, 34, 3, 2), (32, 43, 2, 2)],
    "CDLADVANCEBLOCK, third far smaller": [(0, 16, 1, 2), (12, 34, 1, 2), (33, 40, 1, 2)],
    "CDLADVANCEBLOCK, long upper shadow": [(0, 14, 1, 2), (10, 28, 1, 2), (26, 36, 14, 2)],
    "CDLADVANCEBLOCK, black second": [(0, 30, 1, 2), (33, 31, 3, 2), (34, 38, 2, 2)],
    "CDLCONCEALBABYSWALL": [(0, -16, 0, 0), (-12, -30, 0, 0), (-35, -40, 8, 1), (-26, -44, 0, 0)],
    "CDLDARKCLOUDCOVER": [(0, 20, 2, 2), (24, 6, 1, 2)],
    "CDLEVENINGDOJISTAR": [(0, 20, 2, 2), (25, 26, 2, 2), (20, 4, 2, 2)],
    "CDLEVENINGSTAR": [(0, 20, 2, 2), (24, 28, 2, 2), (22, 4, 2, 2)],
    "CDLHAMMER": [(0, -8, 2, 2), (-9, -5, 0, 12)],
    "CDLHANGINGMAN": [(0, 8, 2, 2), (10, 14, 0, 12)],
    "CDLHOMINGPIGEON": [(0, -20, 2, 2), (-8, -12, 2, 2)],
    "CDLIDENTICAL3CROWS": [(0, -12, 2, 0), (-12, -24, 1, 0), (-24, -36, 1, 1)],
    "CDLINNECK": [(0, -20, 2, 2), (-30, -20, 1, 2)],
    "CDLINVERTEDHAMMER": [(0, -8, 2, 2), (-12, -15, 12, 0)],
    "CDLLADDERBOTTOM": [(0, -8, 2, 2), (-4, -14, 2, 2), (-10, -20, 2, 2), (-16, -24, 8, 2), (-14, -4, 2, 2)],
    "CDLLADDERBOTTOM, white second": [(0, -8, 2, 2), (-12, -9, 2, 2), (-14, -20, 2, 2), (-16, -24, 8, 2), (-14, -4, 2, 2)],
    "CDLMATCHINGLOW": [(0, -12, 2, 2), (-4, -12, 2, 2)],
    "CDLMATHOLD": [(0, 24, 2, 2), (30, 26, 1, 2), (27, 23, 1, 2), (24, 19, 1, 2), (22, 36, 1, 1)],
    "CDLMATHOLD, third opens high": [(0, 24, 2, 2), (28, 26, 1, 2), (28, 23, 1, 2), (24, 19, 1, 2), (22, 36, 1, 1)],
    "CDLMATHOLD, short first": [(0, 4, 2, 2), (10, 7, 1, 2), (8, 3, 1, 2), (6, 3, 1, 2), (5, 20, 1, 1)],
    "CDLMATHOLD, black first": [(24, 0, 2, 2), (30, 26, 1, 2), (-2, -6, 1, 2), (-3, -8, 1, 2), (-5, 36, 1, 1)],
    "CDLMORNINGDOJISTAR": [(0, -20, 2, 2), (-25, -26, 2, 2), (-20, -4, 2, 2)],
    "CDLMORNINGSTAR": [(0, -20, 2, 2), (-24, -28, 2, 2), (-22, -4, 2, 2)],
    "CDLMORNINGSTAR, white first": [(-40, -20, 2, 2), (-46, -48, 2, 2), (-45, -4, 2, 2)],
    "CDLONNECK": [(0, -20, 2, 6), (-34, -26, 1, 2)],
    "CDLPIERCING": [(0, -20, 2, 2), (-26, -6, 2, 1)],
    "CDLSHOOTINGSTAR": [(0, 8, 2, 2), (12, 15, 12, 0)],
    "CDLSTALLEDPATTERN": [(0, 16, 2, 2), (12, 30, 1, 2), (30, 34, 3, 2)],
    "CDLSTICKSANDWICH": [(0, -12, 2, 2), (-8, 2, 2, 2), (4, -12, 2, 2)],
    "CDLTHRUSTING": [(0, -20, 2, 2), (-28, -13, 2, 2)],
    "CDLUNIQUE3RIVER": [(0, -20, 2, 3), (-4, -14, 2, 14), (-22, -18, 2, 2)],
    "CDLUNIQUE3RIVER, short first": [(0, -4, 2, 3), (-1, -3, 2, 14), (-14, -11, 2, 2)],
    "CDLUNIQUE3RIVER, third opens at the low": [(0, -20, 2, 3), (-4, -14, 2, 14), (-28, -24, 2, 2)],
    "CDLUPSIDEGAP2CROWS": [(0, 20, 2, 2), (26, 24, 2, 2), (29, 22, 1, 1)],
    "CDLUPSIDEGAP2CROWS, short first": [(16, 20, 2, 2), (26, 24, 2, 2), (29, 22, 1, 1)],
    "CDLUPSIDEGAP2CROWS, longer second": [(0, 20, 2, 2), (33, 24, 2, 2), (36, 22, 1, 1)],
}
# Bullish forms; upside down they are the bearish ones.
TWO_SIDED_SEQUENCES = {
    "CDL3INSIDE": [(0, -20, 2, 2), (-14, -10, 2, 2), (-10, 3, 2, 2)],
    "CDL3LINESTRIKE": [(0, 10, 2, 2), (8, 18, 2, 2), (15, 26, 2, 2), (29, -4, 2, 2)],
    "CDL3OUTSIDE": [(0, -6, 2, 2), (-9, 6, 2, 2), (6, 12, 2, 2)],
    "CDLABANDONEDBABY": [(0, -20, 2, 2), (-28, -28, 2, 2), (-20, -4, 2, 2)],
    "CDLBREAKAWAY": [(0, -20, 2, 2), (-26, -32, 1, 2), (-31, -36, 1, 2), (-35, -40, 1, 2), (-38, -23, 1, 1)],
    "CDLBREAKAWAY, white fourth": [(0, -20, 2, 2), (-26, -32, 1, 2), (-31, -36, 1, 2), (-40, -35, 1, 2), (-15, -23, 1, 1)],
    "CDLBREAKAWAY, white second and fourth": [(0, -20, 2, 2), (-32, -26, 1, 2), (-31, -36, 1, 2), (-40, -35, 1, 2), (-15, -23, 1, 1)],
    "CDLCOUNTERATTACK": [(0, -18, 2, 2), (-36, -18, 2, 2)],
    "CDLGAPSIDESIDEWHITE": [(0, 8, 2, 2), (14, 22, 2, 2), (14, 23, 2, 2)],
    "CDLGAPSIDESIDEWHITE, third touches first": [(0, 8, 20, 20), (9, 17, 2, 2), (8, 17, 2, 2)],
    "CDLHIKKAKE": [(0, 4, 14, 14), (2, -2, 4, 4), (-3, -8, 2, 2), (-4, 10, 1, 1)],
    "CDLHIKKAKEMOD": [(0, 4, 14, 14), (6, -8, 4, 1), (0, 2, 4, 4), (-2, -6, 5, 3), (-4, 9, 2, 2)],
    "CDLKICKING": [(0, -18, 0, 0), (6, 26, 0, 0)],
    "CDLKICKINGBYLENGTH": [(0, -18, 0, 0), (6, 26, 0, 0)],
    "CDLRISEFALL3METHODS": [(0, 24, 2, 2), (22, 17, 2, 2), (18, 13, 2, 2), (14, 9, 2, 2), (11, 30, 2, 2)],
    "CDLRISEFALL3METHODS, short first": [(0, 4, 8, 12), (8, 5, 2, 2), (6, 3, 2, 2), (4, 1, 2, 2), (3, 24, 2, 2)],
    "CDLRISEFALL3METHODS, third no lower": [(0, 24, 2, 2), (22, 17, 2, 2), (21, 17, 2, 2), (16, 11, 2, 2), (13, 30, 2, 2)],
    "CDLRISEFALL3METHODS, fourth no lower": [(0, 24, 2, 2), (22, 17, 2, 2), (18, 13, 2, 2), (17, 13, 2, 2), (15, 30, 2, 2)],
    "CDLSEPARATINGLINES": [(0, -10, 2, 2), (0, 18, 2, 0)],
    "CDLTASUKIGAP": [(0, 8, 2, 2), (14, 24, 2, 2), (20, 11, 2, 2)],
    "CDLTRISTAR": [(0, 0, 4, 4), (-6, -6, 4, 4), (-3, -3, 4, 4)],
    "CDLXSIDEGAP3METHODS": [(0, 10, 2, 2), (15, 25, 2, 2), (20, 5, 2, 2)],
}
# A hikkake confirmed on bar 5 and a modified one confirmed on bar 10, the first bars TA-Lib reports.
OPENING = [
    (0, 3, 2, 2), (3, 1, 2, 2), (0, 4, 14, 14), (2, -2, 4, 4), (-3, -8, 2, 2), (-4, 10, 1, 1),
    (10, 14, 14, 14), (16, 2, 4, 1), (10, 12, 4, 4), (8, 4, 5, 3), (6, 19, 2, 2),
]

# How many distorted copies are compared before one is kept, how many a pattern gets at most, how often the search may
# find nothing new, and how many hits of every value are kept.
TRIALS, COPIES, MISSES, HITS = 1000, 36, 2, 4
# The changes of a single price that are tried. A hair is far below a tick and far above any rounding error.
STEPS = (-9, -1, -1e-6, 1e-6, 1, 9)
# More bars than any pattern looks back.
CONTEXT = 15


def upside_down(candles):
    return [(-open_, -close, lower, upper) for open_, close, upper, lower in candles]


def placed(base, candles):
    """Rows of open, high, low and close in ticks, for candles given relative to a price."""
    return [(base + open_, base + max(open_, close) + upper, base + min(open_, close) - lower, base + close)
            for open_, close, upper, lower in candles]


class Trader:
    """Draws candles. Only random() is used, because its sequence is the same in every Python version."""

    def __init__(self, seed, low, high):
        self.random = random.Random(seed).random
        self.low, self.high = low, high

    def between(self, low, high):
        return low + int(self.random() * (high - low + 1))

    def one_of(self, choices):
        return choices[self.between(0, len(choices) - 1)]

    def ordinary(self, last_close):
        """A candle of ordinary trading. Outside the price band it always points back."""
        gap = self.between(-8, 8) if self.random() < 0.4 else self.between(-1, 1)
        reach = self.one_of((1, 4, 14, 14, 26))
        body = self.between(-reach, reach)
        if not self.low < last_close < self.high:
            body = abs(body) if last_close <= self.low else -abs(body)
        upper, lower = (self.between(0, self.one_of((1, 5, 10, 24))) for _ in range(2))
        return placed(last_close, [(gap, gap + body, upper, lower)])

    def distorted(self, last_close, candles):
        """A copy with some numbers off by a tick and one larger change: of a number, a whole candle or a color."""
        candles = [[number + (self.between(-1, 1) if self.random() < 0.3 else 0) for number in candle] for candle in candles]
        kind, distance, candle = self.random(), self.between(-4, 4) * self.between(1, 6), self.one_of(candles)
        if kind < 0.5:
            candle[self.between(0, 3)] += distance
        elif kind < 0.8:
            candle[:2] = candle[0] + distance, candle[1] + distance
        rows = placed(last_close, [(open_, close, max(upper, 0), max(lower, 0)) for open_, close, upper, lower in candles])
        if kind >= 0.8:
            at = self.between(0, len(rows) - 1)
            rows[at] = tuple(self.one_of(recolored(np.array(rows[at]))).tolist())
        return rows


def recolored(candles):
    """Candles (..., 4) in the other color: with their ends swapped, with the same close, and with the same open."""
    open_, high, low, close = np.moveaxis(candles, -1, 0)
    above, below = high - np.maximum(open_, close), np.minimum(open_, close) - low
    bodies = [(close, open_), (2 * close - open_, close), (open_, 2 * open_ - close)]
    return [np.stack([o, np.maximum(o, c) + above, np.minimum(o, c) - below, c], axis=-1) for o, c in bodies]


def edges(function, windows, count):
    """For every window (trial, bar, field): how TA-Lib's answer on its last bar reacts to small changes in the last
    `count` candles, as a set of (change, answer before, answer after). Change 0 is the window as it is."""
    bars = windows.shape[1]
    copies = [windows]
    for at in range(bars - count, bars):
        moved = [windows[:, at] + step * np.eye(4)[field] for field in range(4) for step in STEPS]
        for candle in moved + recolored(windows[:, at]):
            candle[:, 1], candle[:, 2] = candle.max(axis=1), candle.min(axis=1)
            copies.append(windows.copy())
            copies[-1][:, at] = candle
    answers = function(*np.concatenate(copies).reshape(-1, 4).T)[bars - 1::bars].reshape(len(copies), -1).T.tolist()
    return [{(change, row[0], answer) for change, answer in enumerate(row) if change == 0 or answer != row[0]}
            for row in answers]


def keep_edge_cases(rows, trader, name):
    forms = [candles for key, candles in SEQUENCES.items() if key.split(",")[0] == name]
    bullish = [candles for key, candles in TWO_SIDED_SEQUENCES.items() if key.split(",")[0] == name]
    forms += bullish + [upside_down(candles) for candles in bullish]
    for candles in forms:
        rows += trader.ordinary(rows[-1][3])
        rows += placed(rows[-1][3], candles)
    seen, copies, misses = Counter(), 0, 0
    # Every reaction once, and every answer other than 0 a few times.
    is_new = lambda reaction: seen[reaction] < (HITS if reaction[0] == 0 and reaction[1] else 1)
    while copies < COPIES and misses < MISSES:
        trials = []
        for _ in range(TRIALS):
            added = trader.ordinary(rows[-1][3])
            added += trader.distorted(added[-1][3], trader.one_of(forms)) if forms else trader.ordinary(added[-1][3])
            trials.append(added)
        windows = np.array([rows[-CONTEXT:] + added for added in trials], dtype=float)
        found = edges(getattr(talib, name), windows, max(2, len(trials[0]) - 1))
        news = [sum(map(is_new, reactions)) for reactions in found]
        best = news.index(max(news))
        if news[best] == 0:
            misses += 1
            continue
        copies += 1
        seen.update(found[best])
        rows += trials[best]


def stars_on_the_line(last_close):
    """A morning and an evening star whose last close lies exactly 30% into the first body, at prices where it matters
    how often that line is rounded: TA-Lib does it once on the way up and twice on the way down."""
    morning = [(0, -20, 2, 2), (-26, -28, 2, 2), (-28, -14, 2, 2)]

    def rounding_matters(first_open, sign):
        open_, first_close, last = (price / 100 for price in (first_open, first_open - 20 * sign, first_open - 14 * sign))
        body = abs(first_close - open_)
        once = float(Fraction(first_close) + sign * Fraction(body) * Fraction(0.3))
        twice = first_close + sign * (body * 0.3)
        return (sign * last > sign * once) != (sign * last > sign * twice)

    return [row for sign, candles in ((1, morning), (-1, upside_down(morning)))
            for row in placed(next(price for price in range(last_close, 0, -1) if rounding_matters(price, sign)), candles)]


def ordinary_series():
    trader = Trader(1, 700, 1300)
    rows = placed(1000, OPENING)
    while len(rows) < 600:
        rows += trader.ordinary(rows[-1][3])
    return np.array(rows + stars_on_the_line(rows[-1][3])) / 100


def edge_series():
    trader = Trader(2, 120, 280)
    rows = placed(200, OPENING)
    while len(rows) < CONTEXT:
        rows += trader.ordinary(rows[-1][3])
    for name in PATTERNS:
        keep_edge_cases(rows, trader, name)
    return np.array(rows) / 4


def rounding_series():
    trader = Trader(34, 60, 140)
    rows = []
    while len(rows) < 400:
        gap = trader.between(-3, 3) if trader.random() < 0.4 else 0
        candle = (gap, gap + trader.between(-3, 3), trader.between(0, 3), trader.between(0, 3))
        last_close = rows[-1][3] if rows else 100
        rows += placed(last_close if 60 < last_close < 140 else 100, [candle])
    # One with a huge body and one with a huge shadow, both within the first averages.
    rows[3] = (100, 7654321, 97, 7654000)
    rows[6] = (100, 5432167, 97, 101)
    return np.array(rows) / 100


def possible_values(function):
    """Every value besides 0 that TA-Lib documents for a pattern."""
    flags = " ".join(function.output_flags["integer"])
    sizes = [100] + [80] * ("Weak Pattern" in flags) + [200] * ("Confirmation Pattern" in flags)
    signs = [1] * ("can be positive" in flags) + [-1] * ("can be negative" in flags)
    return {sign * size for sign in signs for size in sizes}


def judged(prices):
    """A series with the bars on which TA-Lib finds each pattern, grouped by value."""
    hits = {}
    for name in PATTERNS:
        values = getattr(talib, name)(*prices.T)
        hits[name] = {int(value): np.flatnonzero(values == value).tolist() for value in sorted(set(values.tolist()) - {0})}
    return {**{field: column.tolist() for field, column in zip(("open", "high", "low", "close"), prices.T)}, "hits": hits}


def main():
    series = {name: judged(prices) for name, prices in
              (("ordinary", ordinary_series()), ("edges", edge_series()), ("rounding", rounding_series()))}
    for name in PATTERNS:
        missing = possible_values(abstract.Function(name)).difference(*(entry["hits"][name] for entry in series.values()))
        if missing:
            raise SystemExit(f"{name} never returns {sorted(missing)}: change a seed or a sequence")

    version = talib.__ta_version__.decode().split()[0]
    compact = {"separators": (",", ":")}
    parts = [f'"source":"TA-Lib {version}, scripts/reference/patterns.py; invented prices, not market data"',
             f'"lookback":{json.dumps({name: abstract.Function(name).lookback for name in PATTERNS}, **compact)}']
    for name, entry in series.items():
        parts.append(f'"{name}":{{' + ",\n".join(f'"{key}":{json.dumps(value, **compact)}' for key, value in entry.items()) + "}")
    TARGET.write_text("{" + ",\n".join(parts) + "}\n", encoding="utf-8", newline="\n")

    print({name: len(entry["open"]) for name, entry in series.items()}, "bars,", TARGET.stat().st_size, "bytes")
    count = {name: sum(len(bars) for entry in series.values() for bars in entry["hits"][name].values()) for name in PATTERNS}
    print("fewest hits:", ", ".join(f"{name} {count[name]}" for name in sorted(PATTERNS, key=count.get)[:10]))


if __name__ == "__main__":
    main()
