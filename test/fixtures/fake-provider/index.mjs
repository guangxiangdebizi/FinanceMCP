/** Test-only data source. Nothing under src/ knows about it. */
import { registerProvider } from '../../../build/providers/registry.js';
import { ProviderError } from '../../../build/providers/types.js';

export const fakeProvider = {
  id: 'fakesource',
  label: '测试数据源',
  defaultPriority: 25,
  credentials: [{ field: 'fakeToken', env: 'FAKE_SOURCE_TOKEN', header: 'x-fake-source-token' }],
  tools: ['futures_data', 'index_data'],
  supports: ({ args }) => args.symbol !== 'UNSUPPORTED',
  async execute({ args }, ctx) {
    const symbol = String(args.symbol ?? args.code);
    if (symbol.startsWith('ERROR:')) throw new ProviderError(symbol.slice(6), `fake ${symbol.slice(6)}`);
    if (symbol === 'CRASH') throw new Error('unexpected');
    return {
      kind: 'tables',
      tables: [{
        title: '假数据',
        columns: [{ key: 'symbol', label: '代码' }, { key: 'price', label: '价格', unit: 'CNY' }],
        rows: symbol === 'NOROWS' ? [] : [{ symbol, price: 1.5 }],
        total: 3,
      }],
      notes: [`凭证长度 ${ctx.credential('fakeToken')?.length ?? 0}`, `他源凭证 ${ctx.credential('tushareToken') ?? '不可见'}`],
    };
  },
};

export const registerFakeProvider = () => registerProvider(fakeProvider);
