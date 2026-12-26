import { columns, createOpenProvider, DATE_PROPERTY, isoRange, matching, num, type OpenEndpoint, query } from '../openCatalog.js';
import { ProviderError } from '../types.js';

/** Every currency the ECB quotes, under the names people ask for. */
const CURRENCY_NAMES = '美元 人民币 日元 欧元 港币 港元 英镑 澳元 加元 瑞郎 瑞士法郎 韩元 新加坡元 新西兰元 泰铢 印尼盾 马来西亚林吉特 菲律宾比索 印度卢比 墨西哥比索 '
  + '巴西雷亚尔 土耳其里拉 南非兰特 以色列谢克尔 挪威克朗 瑞典克朗 丹麦克朗 冰岛克朗 波兰兹罗提 捷克克朗 匈牙利福林 罗马尼亚列伊';

const currencyOf = (value: unknown) => matching(value, /^[A-Za-z]{3}$/, '货币代码应为 3 位字母，如 USD').toUpperCase();

const ENDPOINTS: readonly OpenEndpoint[] = [
  {
    name: 'rates',
    title: '外汇汇率（欧洲央行参考价）',
    summary: '人民币、美元、欧元、日元、港元等约 30 种货币的最新或历史日汇率，1999 年起',
    category: '外汇',
    aliases: `汇率 外汇 兑换 换算 走势 ${CURRENCY_NAMES} frankfurter ecb exchange rate`,
    notFor: /中间价|牌价|离岸|CNH|远期|掉期|利率/i,
    properties: {
      base: { type: 'string', maxLength: 3, description: '基准货币，默认 USD' },
      symbols: { type: 'array', items: { type: 'string', maxLength: 3 }, description: "目标货币，如 ['CNY','JPY']，最多 6 个，默认 ['CNY']" },
      start_date: DATE_PROPERTY('起始日；不填只返回最新一天'),
      end_date: DATE_PROPERTY('结束日，默认最新'),
    },
    async run(args, client) {
      const base = currencyOf(args.base ?? 'USD');
      const symbols = [...new Set((args.symbols ?? ['CNY']).map(currencyOf))] as string[];
      if (symbols.length === 0 || symbols.length > 6) throw new ProviderError('invalid_input', '目标货币为 1 到 6 个');
      if (symbols.includes(base)) throw new ProviderError('invalid_input', '目标货币不能与基准货币相同');
      if (args.end_date && !args.start_date) throw new ProviderError('invalid_input', '填写 end_date 时必须同时填写 start_date');
      const range = args.start_date ? isoRange(args.start_date, args.end_date, 0) : undefined;
      const path = range ? `${range.start}..${args.end_date ? range.end : ''}` : 'latest';
      const body = await client.json(`https://api.frankfurter.dev/v1/${path}?${query({ base, symbols: symbols.join(',') })}`, { ttlMs: 60 * 60 * 1000 });
      if (!body.rates) throw new ProviderError('invalid_response', 'Frankfurter 的回答里没有汇率，请稍后再试');
      const days: [string, any][] = range ? Object.entries(body.rates) : [[body.date, body.rates]];
      return {
        table: {
          title: `1 ${base} 可兑换`,
          columns: columns(['date', '日期', 'date'], ...symbols.map(symbol => [symbol, symbol, 'number'] as const)),
          rows: days.map(([date, rates]) => ({ date, ...Object.fromEntries(symbols.map(symbol => [symbol, num(rates?.[symbol])])) }))
            .sort((left, right) => right.date.localeCompare(left.date)),
        },
        notes: ['欧洲央行工作日参考汇率，不是实时成交价，也不是人民币中间价'],
      };
    },
  },
];

export const frankfurterProvider = createOpenProvider('frankfurter', 'Frankfurter', ENDPOINTS);
