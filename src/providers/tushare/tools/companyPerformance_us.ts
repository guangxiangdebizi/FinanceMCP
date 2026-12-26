import { formatUsIndicatorData } from '../../../tools/companyPerformanceDetail_us/usIndicators.js';
import { formatUsBalanceData, formatUsCashflowData, formatUsIncomeData } from '../../../tools/companyPerformanceDetail_us/usStatements.js';
import { statementTool } from './itemStatements.js';

export const companyPerformance_us = statementTool('美股', {
  income: { title: '利润表', api: 'us_income', format: formatUsIncomeData },
  balance: { title: '资产负债表', api: 'us_balancesheet', format: formatUsBalanceData },
  cashflow: { title: '现金流量表', api: 'us_cashflow', format: formatUsCashflowData },
  indicator: { title: '财务指标', api: 'us_fina_indicator', format: formatUsIndicatorData },
});
