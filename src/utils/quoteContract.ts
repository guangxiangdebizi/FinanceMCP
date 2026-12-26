import { ProviderError, type ToolRequest } from '../providers/types.js';
import type { DailyQuote } from '../quotes/contract.js';
import type { ToolResult } from '../toolResult.js';

/** A provider that cannot attest to its price basis must never satisfy an explicit adjustment. */
export function applyQuoteContract(request: ToolRequest, quote: DailyQuote | undefined, result: ToolResult): ToolResult {
  const { args } = request;
  if (request.tool !== 'stock_data' || String(args.market_type).trim().toLowerCase() !== 'cn'
    || (String(args.timeframe ?? '').trim().toLowerCase() || 'daily') !== 'daily') return result;
  const requested = String(args.adjust ?? '').trim().toLowerCase();
  const basis = quote?.basis ?? {
    adjust: 'unknown', baseDate: null, frequency: 'unknown', currency: 'unknown', volumeUnit: 'unknown', amountUnit: 'unknown',
  };
  if (requested && requested !== basis.adjust) {
    throw new ProviderError('unsupported', '复权口径不匹配', undefined, '无法确认所要求的复权口径');
  }
  const summary = quote
    ? `日线口径: ${basis.adjust}${basis.baseDate ? '，基准日 ' + basis.baseDate : ''}；序列单位: ${basis.currency}、${basis.volumeUnit}、${basis.amountUnit}`
    : '上游未确认复权口径、频率及单位，不宜直接与其他源拼接。';
  return {
    ...result,
    content: result.content?.map((item, index) => index ? item : { ...item, text: summary + '\n' + item.text }),
    structuredContent: { ...result.structuredContent as object, basis },
    // The full series is for clients, not a second copy of the table in model context.
    ...(quote && { _meta: { ...result._meta as object, 'finance-mcp/dailyQuote': quote } }),
  };
}
