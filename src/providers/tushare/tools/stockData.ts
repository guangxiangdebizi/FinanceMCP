import { ProviderError } from '../../types.js';
import { dailyQuote, DAILY_QUOTE } from '../../../quotes/contract.js';
import { ADJUST_LABELS, barNotices, factorsOf, numberColumn, quoteTable, TIMEFRAME_LABELS, type QuoteColumn } from '../../../quotes/table.js';
import type { Bars } from '../../../quotes/types.js';
import { prepareStockDataRequest, stockDataFailure, type StockDataArgs } from '../../../tools/stockDataDetail/request.js';
import { convertUnit } from '../../../utils/units.js';
import { incompleteNotice, type TushareRow } from '../client.js';
import { shown } from '../figures.js';
import { readQuotes, type Market, type Quotes } from '../quotes.js';
import { resolveStockCodes } from '../stockCodeResolver.js';
import { formatTushareAmountWan } from '../units.js';

type Column = readonly [field: string, label: string];

const OHLC: readonly Column[] = [['open', '开盘'], ['high', '最高'], ['low', '最低'], ['close', '收盘']];
const equity = (lots: string, currency: string): readonly Column[] => [
  ['open', '开盘'], ['close', '收盘'], ['high', '最高'], ['low', '最低'], ['vol', `成交量(${lots})`], ['amount', `成交额(万${currency})`],
];

/** Columns of the daily table, by the names the interface uses. */
const DAILY_COLUMNS: Readonly<Record<string, readonly Column[]>> = {
  cn: equity('手', '元'),
  fund: equity('手', '元'),
  hk: equity('股', '港元'),
  us: equity('股', '美元'),
  fx: [
    ['bid_open', '买入开盘'], ['bid_high', '买入最高'], ['bid_low', '买入最低'], ['bid_close', '买入收盘'],
    ['ask_open', '卖出开盘'], ['ask_high', '卖出最高'], ['ask_low', '卖出最低'], ['ask_close', '卖出收盘'], ['tick_qty', '报价笔数'],
  ],
  futures: [
    ...OHLC, ['settle', '结算'], ['change1', '涨跌1'], ['change2', '涨跌2'], ['vol', '成交量(手)'], ['amount', '成交金额(万元)'], ['oi', '持仓量(手)'],
  ],
  repo: [['repo_maturity', '期限品种'], ['weight', '加权利率(%)'], ['amount', '成交金额(万元)'], ['num', '成交笔数']],
  convertible_bond: [
    ...OHLC, ['change', '涨跌'], ['pct_chg', '涨跌幅(%)'], ['vol', '成交量(手)'], ['amount', '成交金额(万元)'],
    ['bond_value', '纯债价值'], ['bond_over_rate', '纯债溢价率(%)'], ['cb_value', '转股价值'], ['cb_over_rate', '转股溢价率(%)'],
  ],
  options: [
    ['exchange', '交易所'], ['pre_settle', '昨结算'], ['pre_close', '前收盘'], ...OHLC,
    ['settle', '结算'], ['vol', '成交量(手)'], ['amount', '成交金额(万元)'], ['oi', '持仓量(手)'],
  ],
};

const PRICES = new Set(['open', 'high', 'low', 'close']);
const PRICE_DECIMALS = 4;

function dailyColumns({ bars, rows, market }: Quotes, name: string): QuoteColumn[] {
  const cell = (row: TushareRow, field: string, index: number) => {
    if (field === 'amount') return formatTushareAmountWan(row.amount, market.api);
    if (PRICES.has(field) && bars.adjust !== 'none') return numberColumn('', bars.fields[field], PRICE_DECIMALS).cell(index);
    return shown(row[field]);
  };
  return DAILY_COLUMNS[name].map(([field, label]) => ({ label, cell: index => cell(rows[index], field, index) }));
}

/** Weeks and months are put together from days, so they have only what adds up. */
function periodColumns({ fields }: Bars, { currency, volume }: Market): QuoteColumn[] {
  const wan = (fields.amount ?? new Float64Array()).map(value => (Number.isFinite(value) ? convertUnit(value, '元', '万元') : NaN));
  return [
    ...OHLC.filter(([field]) => fields[field]).map(([field, label]) => numberColumn(label, fields[field], PRICE_DECIMALS)),
    ...(volume ? [numberColumn(`成交量(${volume.name})`, fields.raw_volume ?? fields.volume, 0)] : []),
    ...(fields.amount ? [numberColumn(`成交额(万${currency})`, wan, 2)] : []),
  ];
}

export const stockData = {
  async run(input: StockDataArgs) {
    try {
      const { plan, request, start } = prepareStockDataRequest(input);
      const quotes = await readQuotes(request);
      if (!quotes || quotes.bars.times[quotes.bars.times.length - 1] < start) {
        throw new ProviderError('empty', `未找到${request.market}市场${request.code}的行情数据`);
      }
      const { bars, market } = quotes;
      const daily = request.timeframe === 'daily';
      const columns: QuoteColumn[] = [
        { label: '交易日期', cell: index => bars.times[index] },
        ...(daily ? dailyColumns(quotes, request.market) : periodColumns(bars, market)),
      ];
      const factors = await factorsOf(plan, bars, request, start, quotes.rows.map(row => row.close ?? row.bid_close));
      const { text } = quoteTable(bars, columns, start, factors);
      const kinds = [...(daily ? [] : [TIMEFRAME_LABELS[request.timeframe]]), ...(market.factor && (market.adjust || request.adjust) ? [ADJUST_LABELS[bars.adjust]] : [])];
      const title = `# ${request.code} ${market.title}行情数据${kinds.length ? `（${kinds.join('，')}）` : ''}`;
      const notices = incompleteNotice({ data: [...quotes.rows], truncated: quotes.truncated }) + barNotices(bars, request.timeframe);
      const names = ['cn', 'us', 'hk'].includes(request.market) ? await resolveStockCodes([request.code]) : '';
      return {
        content: [{ type: 'text', text: `${title}\n\n${notices}${text}${factors.legend}${names}` }],
        [DAILY_QUOTE]: dailyQuote(request, bars, start, quotes.truncated),
      };
    } catch (error) {
      console.error('获取股票数据失败:', error);
      return stockDataFailure(error);
    }
  },
};
