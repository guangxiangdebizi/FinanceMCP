import type { TushareRow } from '../../providers/tushare/client.js';
import { CASHFLOW_SECTIONS } from './statementFields.js';
import { basicTable, fullTables, type Statement } from './statementTables.js';

export const CASHFLOW: Statement = {
  sections: CASHFLOW_SECTIONS,
  basic: [
    'net_profit', 'n_cashflow_act', 'n_cashflow_inv_act', 'n_cash_flows_fnc_act', 'free_cashflow',
    'n_incr_cash_cash_equ', 'c_cash_equ_beg_period', 'c_cash_equ_end_period', 'eff_fx_flu_cash',
  ],
};

export const formatBasicCashFlow = (rows: readonly TushareRow[]) => basicTable(CASHFLOW, rows);
export const formatCashflowAll = (rows: readonly TushareRow[]) => fullTables(CASHFLOW, rows);
