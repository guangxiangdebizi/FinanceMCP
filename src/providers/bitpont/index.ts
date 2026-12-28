import { tokenAmountFromAtoms } from '../../utils/units.js';
import { columns, createOpenProvider, type OpenClient } from '../openCatalog.js';
import { ProviderError } from '../types.js';

const markets = [
  { network: 'ethereum', chainId: 1, asset: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', pool: '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2' },
  { network: 'base', chainId: 8453, asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', pool: '0xa238dd80c259a72e81d7e4664a9801593f98d1c5' },
] as const;

const USDC_DECIMALS = 6;
const MAX_BLOCK_AGE_MS = 5 * 60_000;
const CLOCK_SKEW_MS = 30_000;

// Broad discovery is useful, but a request for a different asset is not a USDC comparison.
const DISCOVERY = /^(?:Aave(?:\s*v3)?|DeFi|稳定币|Bitpont)\s*(?:借贷|存款|借款|lending|supply|borrow)?\s*(?:利率|rates?|AP[RY])?$/i;

function appliesTo(query: string): boolean {
  if (/\b(?:USDC\.e|USDbC)\b/i.test(query)) return false;
  if (/(?:^|[\s(])bridged\s+USDC\b|(?<!非)桥接版?\s*USDC\b/i.test(query)) return false;
  if (/\bUSDC\s*\(\s*(?:bridged|桥接版?)\s*\)/i.test(query)) return false;
  if (!/\bUSDC\b/i.test(query)) return DISCOVERY.test(query);
  const version = /\baave\s*v(\d+)/i.exec(query)?.[1];
  if (version && version !== '3') return false;
  const network = /\bon\s+(?!aave\b)([a-z0-9-]+)\b/i.exec(query)?.[1] ?? /([a-z0-9-]+)\s*链(?!上)/i.exec(query)?.[1];
  return !network || markets.some(m => m.network === network.toLowerCase());
}

async function reserve(client: OpenClient, { network, chainId, asset, pool }: typeof markets[number]) {
  const body = await client.json('https://www.bitpont.com/api/v1/read/aave.reserve?network=' + network, { ttlMs: 15_000 });
  const d = body?.data;
  const availableUsdc = tokenAmountFromAtoms(d?.liquidity, USDC_DECIMALS);
  if (body?.resource !== 'aave.reserve' || body.state !== 'available' || body.freshness !== 'observed'
    || d?.chainId !== chainId || d.asset !== asset || d.pool !== pool || d.decimals !== USDC_DECIMALS
    || !Number.isSafeInteger(d.blockTimestampMs)
    || ![d.apy, d.variableBorrowApr].every(n => Number.isFinite(n) && n >= 0)
    || ![d.active, d.paused, d.frozen, d.borrowEnabled].every(flag => typeof flag === 'boolean')
    || availableUsdc === undefined) {
    throw new ProviderError('invalid_response', network + ' 储备数据无法核验，请稍后再试');
  }
  const age = Date.now() - d.blockTimestampMs;
  if (age < -CLOCK_SKEW_MS || age > MAX_BLOCK_AGE_MS) throw new ProviderError('invalid_response', network + ' 区块时间异常或数据已过期');

  return {
    network, observedAt: new Date(d.blockTimestampMs).toISOString(),
    supplyApy: d.apy, variableBorrowApr: d.variableBorrowApr, availableUsdc,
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
  appliesTo,
  notFor: /历史|走势|K\s*线|昨日|昨天|过去|价格|汇率|币价|\d+\s*(?:天|周|个月|days?|weeks?|months?)|\d{4}[-/年]\d{1,2}|\b(?:history|historical|yesterday|prices?|chart|exchange rate)\b/i,
  properties: {
    network: { type: 'string', enum: markets.map(m => m.network), description: '指定一条链，省略时对比两条链' },
  },
  async run(args, client) {
    const selected = markets.filter(m => args.network === undefined || m.network === args.network);
    const results = await Promise.allSettled(selected.map(m => reserve(client, m)));
    const rows = results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
    const notes = ['可用流动性是全池余额，不代表个人可提取额度。利率为各链区块时点快照，存款 APY 不含激励。'];
    for (const [i, result] of results.entries()) {
      if (result.status === 'rejected') {
        if (!rows.length) throw result.reason;
        const reason = result.reason instanceof ProviderError ? '：' + result.reason.message : '';
        notes.push(selected[i].network + ' 暂无可核验数据，未参与对比' + reason);
      }
    }
    return {
      table: {
        title: 'Aave V3 USDC',
        columns: columns(['network', '网络'], ['supplyApy', '存款 APY', 'number', '%'],
          ['variableBorrowApr', '浮动借款 APR', 'number', '%'], ['availableUsdc', '可用流动性', 'string', 'USDC'],
          ['observedAt', '区块时间 (UTC)'], ['active', '启用', 'boolean'], ['paused', '暂停', 'boolean'],
          ['frozen', '冻结', 'boolean'], ['borrowEnabled', '借款开关', 'boolean']),
        rows,
      },
      notes,
    };
  },
}]);
