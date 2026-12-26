import { formatHkBalanceData, formatHkCashflowData, formatHkIncomeData } from '../../../tools/companyPerformanceDetail_hk/hkStatements.js';
import { statementTool } from './itemStatements.js';

export const companyPerformance_hk = statementTool('港股', {
  income: { title: '利润表', api: 'hk_income', format: formatHkIncomeData },
  balance: { title: '资产负债表', api: 'hk_balancesheet', format: formatHkBalanceData },
  cashflow: { title: '现金流量表', api: 'hk_cashflow', format: formatHkCashflowData },
});
