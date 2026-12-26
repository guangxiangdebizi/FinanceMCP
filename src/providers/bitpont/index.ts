import { columns, createOpenProvider, type OpenClient } from '../openCatalog.js';
import { ProviderError } from '../types.js';

const markets = [
  { network: 'ethereum', chainId: 1, asset: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', pool: '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2' },
  { network: 'base', chainId: 8453, asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', pool: '0xa238dd80c259a72e81d7e4664a9801593f98d1c5' },
] as const;

async function reserve(client: OpenClient, { network, chainId, asset, pool }: typeof markets[number]) {
  const body = await client.json('https://www.bitpont.com/api/v1/read/aave.reserve?network=' + network, { ttlMs: 30000 });
  const d = body?.data;
  if (body?.resource !== 'aave.reserve' || body.state !== 'available' || body.freshness !== 'observed'
    || d?.chainId !== chainId || d.asset !== asset || d.pool !== pool || d.decimals !== 6
    || !Number.isSafeInteger(d.blockTimestampMs)
    || ![d.apy, d.variableBorrowApr].every(n => Number.isFinite(n) && n >= 0)
    || ![d.active, d.paused, d.frozen, d.borrowEnabled].every(flag => typeof flag === 'boolean')
    || typeof d.liquidity !== 'string' || !/^\d{1,78}$/.test(d.liquidity)) {
    throw new ProviderError('invalid_response', network + ' 储备数据无法核验，请稍后再试');
  }
  const age = Date.now() - d.blockTimestampMs;
  if (age < -30000 || age > 300000) throw new ProviderError('invalid_response', network + ' 区块时间异常或数据已过期');

  // Keep the six USDC decimals even when the atomic amount exceeds Number.MAX_SAFE_INTEGER.
  const units = d.liquidity.padStart(7, '0');
  return {
    network, observedAt: new Date(d.blockTimestampMs).toISOString(),
    supplyApy: d.apy, variableBorrowApr: d.variableBorrowApr,
    availableUsdc: units.slice(0, -6) + '.' + units.slice(-6),
    active: d.active, paused: d.paused, frozen: d.frozen, borrowEnabled: d.borrowEnabled,
  };
}

export const bitpontProvider = createOpenProvider('bitpont', 'Bitpont', [{
  name: 'aave_usdc',
  title: 'Aave V3 USDC 储备与利率',
  summary: '以太坊和 Base 链上原生 USDC 的当前存款 APY、浮动借款 APR、可用流动性与储备状态',
  category: '加密货币',
  market: '加密货币',
  aliases: '稳定币 借贷 存款利率 DeFi Ethereum Base Aave USDC lending liquidity supply APY borrow APR',
  notFor: /历史|走势|K线|historical|history/i,
  properties: {
    network: { type: 'string', enum: markets.map(m => m.network), description: '指定一条链，省略时对比两条链' },
  },
  async run(args, client) {
    const selected = markets.filter(m => args.network === undefined || m.network === args.network);
    const results = await Promise.allSettled(selected.map(m => reserve(client, m)));
    const rows = results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
    const notes = ['可用流动性是全池余额，不代表个人可提取额度。利率为当前快照。'];
    for (const [i, result] of results.entries()) {
      if (result.status === 'rejected') {
        if (!rows.length) throw result.reason;
        notes.push(selected[i].network + ' 暂无可核验数据，未参与对比');
      }
    }
    return {
      table: {
        title: 'Aave V3 USDC',
        columns: columns(['network', '网络'], ['supplyApy', '存款 APY', 'number', '%'],
          ['variableBorrowApr', '浮动借款 APR', 'number', '%'], ['availableUsdc', '可用流动性 (USDC)'],
          ['observedAt', '区块时间 (UTC)'], ['active', '启用', 'boolean'], ['paused', '暂停', 'boolean'],
          ['frozen', '冻结', 'boolean'], ['borrowEnabled', '允许借款', 'boolean']),
        rows,
      },
      notes,
    };
  },
}]);
