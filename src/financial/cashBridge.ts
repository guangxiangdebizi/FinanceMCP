import { difference, sum, type Normalized } from './facts.js';
import { ratio } from './ratios.js';

// Only signed cash-flow contributions are additive. The total, when
// supplied, is a cross-check, never an additional contribution.
export const adjustments = [
  'stock_compensation', 'depreciation_amortization', 'deferred_tax', 'investment_gains_losses',
  'impairment', 'other_reconciling', 'receivables', 'inventories', 'prepaids_other_assets',
  'payables', 'accrued_liabilities', 'other_liabilities', 'other_adjustment',
] as const;

type Lines = Map<string, Normalized>;

function bridge(lines: Lines) {
  const income = lines.get('net_income')!.normalized!;
  const cash = lines.get('operating_cash_flow')!.normalized!;
  const total = lines.get('total_adjustments')?.normalized;
  const contributions = adjustments.flatMap(concept => {
    const row = lines.get(concept);
    return row?.normalized === undefined ? [] : [{ concept, value: row.normalized, record_id: row.recordId }];
  });
  const explained = sum(contributions.map(item => item.value));
  const gap = difference(cash, income);
  const residual = difference(gap, explained);
  const totalDifference = total === undefined ? undefined : difference(gap, total);
  const conversion = ratio(cash, income);
  return {
    income, cash, gap, contributions, explained, residual, total_difference: totalDifference,
    conversion, profitability: conversion.reason ? 'break_even' : income.startsWith('-') ? 'loss' : 'profit',
    status: totalDifference && totalDifference !== '0' ? 'conflicting_total'
      : residual !== '0' ? 'unexplained' : 'ties_out',
    next: residual !== '0' || (totalDifference && totalDifference !== '0')
      ? '核对现金流量表调节明细、合计与重列版本，不能把残差分配给未提供的科目。'
      : '勾稽成立不证明明细齐全或经营原因。回款解释须另查账龄、信用政策与收入变动。',
  };
}

export function cashBridge(lines: Lines, previous?: Lines) {
  const current = bridge(lines);
  if (!previous) return { current };
  const prior = bridge(previous);
  // A line absent in either period is not a zero. Compare only paired
  // lines and recompute each residual on precisely that common set.
  const paired = current.contributions.flatMap(item => {
    const before = prior.contributions.find(row => row.concept === item.concept);
    return before ? [{ concept: item.concept, before: before.value, after: item.value,
      change: difference(item.value, before.value), records: [before.record_id, item.record_id] }] : [];
  });
  const unmatched = [...new Set([...current.contributions, ...prior.contributions].map(item => item.concept))]
    .filter(id => !paired.some(row => row.concept === id));
  const before = difference(prior.gap, sum(paired.map(item => item.before)));
  const after = difference(current.gap, sum(paired.map(item => item.after)));
  const income = difference(current.income, prior.income);
  const cash = difference(current.cash, prior.cash);
  const residual = difference(after, before);
  const explained = sum(paired.map(item => item.change));
  const check = difference(cash, sum([income, explained, residual]));
  return { current, prior, delta: { cash, income, paired, unmatched, explained, residual, before, after, check } };
}
