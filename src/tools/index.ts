import { timestampTool } from './timestampTool.js';
import { financeNews } from './financeNews.js';
import { stockData } from './stockData.js';
import { stockDataMinutes } from './stockDataMinutes.js';
import { indexData } from './indexData.js';
import { macroEcon } from './macroEcon.js';
import { companyPerformance } from './companyPerformance.js';
import { fundData } from './fundData.js';
import { fundManagerByName } from './fundManagerByName.js';
import { convertibleBond } from './convertibleBond.js';
import { blockTrade } from './blockTrade.js';
import { moneyFlow } from './moneyFlow.js';
import { marginTrade } from './marginTrade.js';
import { companyPerformance_hk } from './companyPerformance_hk.js';
import { companyPerformance_us } from './companyPerformance_us.js';
import { csiIndexConstituents } from './csiIndexConstituents.js';
import { dragonTigerInst } from './dragonTigerInst.js';
import { hotNews } from './hotNews.js';
import { futuresData } from './futuresData.js';

/** Every tool FinanceMCP can expose, in tools/list order. Which ones are visible depends on the registry. */
export const toolList = [
  { name: timestampTool.name, description: timestampTool.description, inputSchema: timestampTool.parameters },
  { name: financeNews.name, description: financeNews.description, inputSchema: financeNews.parameters },
  { name: stockData.name, description: stockData.description, inputSchema: stockData.parameters },
  { name: stockDataMinutes.name, description: stockDataMinutes.description, inputSchema: stockDataMinutes.parameters },
  { name: indexData.name, description: indexData.description, inputSchema: indexData.parameters },
  { name: macroEcon.name, description: macroEcon.description, inputSchema: macroEcon.parameters },
  { name: companyPerformance.name, description: companyPerformance.description, inputSchema: companyPerformance.parameters },
  { name: fundData.name, description: fundData.description, inputSchema: fundData.parameters },
  { name: fundManagerByName.name, description: fundManagerByName.description, inputSchema: fundManagerByName.inputSchema },
  { name: convertibleBond.name, description: convertibleBond.description, inputSchema: convertibleBond.parameters },
  { name: blockTrade.name, description: blockTrade.description, inputSchema: blockTrade.parameters },
  { name: moneyFlow.name, description: moneyFlow.description, inputSchema: moneyFlow.parameters },
  { name: marginTrade.name, description: marginTrade.description, inputSchema: marginTrade.parameters },
  { name: companyPerformance_hk.name, description: companyPerformance_hk.description, inputSchema: companyPerformance_hk.parameters },
  { name: companyPerformance_us.name, description: companyPerformance_us.description, inputSchema: companyPerformance_us.parameters },
  { name: csiIndexConstituents.name, description: csiIndexConstituents.description, inputSchema: csiIndexConstituents.parameters },
  { name: dragonTigerInst.name, description: dragonTigerInst.description, inputSchema: dragonTigerInst.parameters },
  { name: hotNews.name, description: hotNews.description, inputSchema: hotNews.parameters },
  { name: futuresData.name, description: futuresData.description, inputSchema: futuresData.parameters },
];
