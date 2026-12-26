import type { TushareRow } from '../../providers/tushare/client.js';
import { BALANCE_SECTIONS } from './statementFields.js';
import { basicTable, fullTables, type Statement } from './statementTables.js';

export const BALANCE: Statement = {
  sections: BALANCE_SECTIONS,
  basic: [
    'total_assets', 'total_cur_assets', 'total_nca', 'total_liab', 'total_cur_liab', 'total_ncl',
    'total_hldr_eqy_inc_min_int', 'total_hldr_eqy_exc_min_int',
  ],
};

export const formatBasicBalance = (rows: readonly TushareRow[]) => basicTable(BALANCE, rows);
export const formatAllBalance = (rows: readonly TushareRow[]) => fullTables(BALANCE, rows);
