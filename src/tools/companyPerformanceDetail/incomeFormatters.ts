import type { TushareRow } from '../../providers/tushare/client.js';
import { INCOME_SECTIONS } from './statementFields.js';
import { basicTable, fullTables, type Statement } from './statementTables.js';

export const INCOME: Statement = {
  sections: INCOME_SECTIONS,
  basic: [
    'basic_eps', 'diluted_eps', 'total_revenue', 'revenue', 'total_cogs', 'oper_cost', 'operate_profit',
    'total_profit', 'income_tax', 'n_income', 'n_income_attr_p', 'ebit', 'ebitda',
  ],
};

export const formatBasicIncome = (rows: readonly TushareRow[]) => basicTable(INCOME, rows);
export const formatAllIncome = (rows: readonly TushareRow[]) => fullTables(INCOME, rows);
