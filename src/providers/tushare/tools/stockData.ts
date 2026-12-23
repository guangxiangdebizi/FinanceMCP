import { TUSHARE_CONFIG } from '../config.js';
import { resolveStockCodes } from '../stockCodeResolver.js';
import { formatTushareAmountWan, normalizeStockBar } from '../units.js';
import { prepareStockDataRequest, stockDataFailure, type StockDataArgs } from '../../../tools/stockDataDetail/request.js';

import { buildIndicators, filterDataToUserRange } from '../../../tools/stockDataDetail/index.js';

type Column = readonly [field: string, label: string];

const OHLC: readonly Column[] = [['open', '开盘'], ['high', '最高'], ['low', '最低'], ['close', '收盘']];

/** 各市场的展示列。成交额由 formatTushareAmountWan 统一换算为“万”。 */
const MARKET_COLUMNS: Readonly<Record<string, readonly Column[]>> = {
  fx: [
    ['bid_open', '买入开盘'], ['bid_high', '买入最高'], ['bid_low', '买入最低'], ['bid_close', '买入收盘'],
    ['ask_open', '卖出开盘'], ['ask_high', '卖出最高'], ['ask_low', '卖出最低'], ['ask_close', '卖出收盘'], ['tick_qty', '报价笔数'],
  ],
  futures: [
    ...OHLC, ['settle', '结算'], ['change1', '涨跌1'], ['change2', '涨跌2'], ['vol', '成交量(手)'], ['amount', '成交金额(万元)'], ['oi', '持仓量(手)'],
  ],
  repo: [['repo_maturity', '期限品种'], ['weight', '加权利率(%)'], ['amount', '成交金额(万元)'], ['num', '成交笔数']],
  convertible_bond: [
    ...OHLC, ['change', '涨跌'], ['pct_chg', '涨跌幅(%)'], ['vol', '成交量(手)'], ['amount', '成交金额(万元)'],
    ['bond_value', '纯债价值'], ['bond_over_rate', '纯债溢价率(%)'], ['cb_value', '转股价值'], ['cb_over_rate', '转股溢价率(%)'],
  ],
  options: [
    ['exchange', '交易所'], ['pre_settle', '昨结算'], ['pre_close', '前收盘'], ...OHLC,
    ['settle', '结算'], ['vol', '成交量(手)'], ['amount', '成交金额(万元)'], ['oi', '持仓量(手)'],
  ],
};

/** 股票和基金。 */
function equityColumns(volumeUnit: string, amountUnit: string): readonly Column[] {
  return [['open', '开盘'], ['close', '收盘'], ['high', '最高'], ['low', '最低'], ['vol', `成交量(${volumeUnit})`], ['amount', `成交额(${amountUnit})`]];
}

function columnsFor(marketType: string, timeframe?: string): readonly Column[] {
  const inShares = ['us', 'hk'].includes(marketType) || (marketType === 'cn' && ['weekly', 'monthly'].includes(timeframe ?? ''));
  const amountUnit = marketType === 'hk' ? '万港元' : marketType === 'us' ? '万美元' : '万元';
  return [['trade_date', '交易日期'], ...(MARKET_COLUMNS[marketType] ?? equityColumns(inShares ? '股' : '手', amountUnit))];
}

export const stockData = {
  async run(input: StockDataArgs) {
    try {
      const {
        args, marketType, requestedIndicators, userStartDate, userEndDate, actualStartDate, actualEndDate,
      } = prepareStockDataRequest(input);
      console.log(`使用Tushare API获取${marketType}市场股票${args.code}的行情数据`);

      // 使用全局配置中的Tushare API设置
      const TUSHARE_API_KEY = TUSHARE_CONFIG.API_TOKEN;
      const TUSHARE_API_URL = TUSHARE_CONFIG.API_URL;

      // 构建请求参数
      const params: any = {
        token: TUSHARE_API_KEY,
        params: {
          ts_code: args.code,
          start_date: actualStartDate,
          end_date: actualEndDate
        }
        // 不设置fields参数，默认返回所有字段
      };

      // 根据不同市场类型设置不同的API名称和参数，默认返回所有字段
      switch(marketType) {
        case 'cn': {
          const timeframe = (args.timeframe || 'daily').toLowerCase();
          if (timeframe === 'weekly') {
            params.api_name = "weekly";
          } else if (timeframe === 'monthly') {
            params.api_name = "monthly";
          } else {
            params.api_name = "daily";
          }
          // 显式字段预算：A股日/周/月线核心字段
          params.fields = "ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount";
          break;
        }

        case 'us':
          params.api_name = "us_daily";
          params.fields = "ts_code,trade_date,open,high,low,close,pre_close,change,pct_change,vol,amount";
          break;

        case 'hk':
          params.api_name = "hk_daily";
          params.fields = "ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount";
          break;

        case 'fx':
          params.api_name = "fx_daily";
          params.fields = "ts_code,trade_date,bid_open,bid_high,bid_low,bid_close,ask_open,ask_high,ask_low,ask_close,tick_qty";
          break;

        case 'futures':
          params.api_name = "fut_daily";
          params.fields = "ts_code,trade_date,open,high,low,close,settle,change1,change2,vol,amount,oi";
          break;

        case 'fund':
          params.api_name = "fund_daily";
          params.fields = "ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount";
          break;

        case 'repo':
          params.api_name = "repo_daily";
          params.fields = "ts_code,trade_date,repo_maturity,weight,amount,num";
          break;

        case 'convertible_bond':
          params.api_name = "cb_daily";
          params.fields = "ts_code,trade_date,open,high,low,close,pre_close,change,pct_chg,vol,amount,bond_value,bond_over_rate,cb_value,cb_over_rate";
          break;

        case 'options':
          params.api_name = "opt_daily";
          params.fields = "ts_code,trade_date,exchange,pre_settle,pre_close,open,high,low,close,settle,vol,amount,oi";
          // 期权接口优先使用trade_date，如果没有指定则使用end_date作为trade_date
          if (requestedIndicators.length > 0) {
            params.params = {
              ts_code: args.code,
              start_date: actualStartDate,
              end_date: actualEndDate
            };
          } else if (!args.start_date && !args.end_date) {
            params.params = { trade_date: actualEndDate };
          } else if (args.end_date && !args.start_date) {
            params.params = { trade_date: actualEndDate };
          } else {
            params.params = {
              ts_code: args.code,
              start_date: actualStartDate,
              end_date: actualEndDate
            };
          }
          if (args.code && args.code.length > 0) {
            params.params.ts_code = args.code;
          }
          break;
      }
      
      console.log(`选择的API接口: ${params.api_name}`);
      console.log(`字段设置: 返回所有可用字段`);
      
      // 设置请求超时
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), TUSHARE_CONFIG.TIMEOUT);
      
      try {
        console.log(`请求Tushare API: ${params.api_name}，参数:`, params.params);
        
        // 发送请求
        const response = await fetch(TUSHARE_API_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify(params),
          signal: controller.signal
        });
        
        if (!response.ok) {
          throw new Error(`Tushare API请求失败: ${response.status}`);
        }
        
        const data = await response.json();
        
        // 处理响应数据
        if (data.code !== 0) {
          throw new Error(`Tushare API错误: ${data.msg}`);
        }
        
        // 确保data.data和data.data.items存在
        if (!data.data || !data.data.items || data.data.items.length === 0) {
          throw new Error(`未找到${marketType}市场股票${args.code}的行情数据`);
        }
        
        // 获取字段名
        const fields = data.data.fields;
        
        // 将数据转换为对象数组
        let stockData = data.data.items.map((item: any) => {
          const result: Record<string, any> = {};
          fields.forEach((field: string, index: number) => {
            result[field] = item[index];
          });
          return result;
        });
        
        // 后面的复权、指标和逐行对应都以“最新在前”为前提，不依赖上游的返回顺序
        stockData.sort((left: any, right: any) => String(right.trade_date).localeCompare(String(left.trade_date)));
        console.log(`成功获取到${stockData.length}条${args.code}股票数据记录（扩展数据范围）`);
        
        // 对A股日线强制应用前复权（qfq）：使用最新交易日因子进行归一
        // 周线/月线跳过复权（adj_factor 为日频，无法直接对应）
        let adjusted = false;
        if (marketType === 'cn' && (!args.timeframe || args.timeframe === 'daily') && stockData.length > 0) {
          try {
            const afParams = {
              api_name: 'adj_factor',
              token: TUSHARE_API_KEY,
              params: {
                ts_code: args.code,
                start_date: actualStartDate,
                end_date: actualEndDate
              },
              fields: 'trade_date,adj_factor'
            } as any;

            const afResp = await fetch(TUSHARE_API_URL, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(afParams),
              signal: controller.signal
            });
            if (!afResp.ok) throw new Error(`adj_factor 请求失败: ${afResp.status}`);
            const afJson = await afResp.json();
            if (afJson.code !== 0) throw new Error(`adj_factor 返回错误: ${afJson.msg}`);
            const afFields: string[] = afJson.data?.fields ?? [];
            const afItems: any[] = afJson.data?.items ?? [];
            const idxDate = afFields.indexOf('trade_date');
            const idxFactor = afFields.indexOf('adj_factor');
            const factorMap = new Map<string, number>();
            for (const row of afItems) {
              const d = String(row[idxDate]);
              const f = Number(row[idxFactor]);
              if (!isNaN(f)) factorMap.set(d, f);
            }

            // 找到stockData中最新交易日的因子
            const latestDate = stockData
              .map((r: any) => String(r.trade_date))
              .sort((a: string, b: string) => b.localeCompare(a))[0];
            const latestFactor = factorMap.get(latestDate);

            // 缺少任何一天的因子就整体不复权：两种价格混在一起会造出假的跳空
            if (latestFactor && stockData.every((row: any) => factorMap.get(String(row.trade_date)))) {
              adjusted = true;
              stockData = stockData.map((row: any) => {
                const ratio = factorMap.get(String(row.trade_date))! / latestFactor; // 前复权：price * f / f_latest
                const adj = (v: any) => (v == null || v === '' || isNaN(Number(v))) ? v : Number((Number(v) * ratio).toFixed(4));
                return { ...row, open: adj(row.open), high: adj(row.high), low: adj(row.low), close: adj(row.close) };
              });
              console.log(`已应用前复权(基于最新交易日因子)到 ${args.code} 的OHLC价格`);
            } else {
              console.warn('复权因子不完整，跳过前复权');
            }
          } catch (e) {
            console.warn('应用前复权失败，继续返回未复权数据:', e);
          }
        }
        
        // 计算技术指标；债券逆回购没有 OHLC
        const mid = (bid: any, ask: any): number => {
          const sides = [parseFloat(bid), parseFloat(ask)].filter(Number.isFinite);
          return sides.length ? sides.reduce((sum, side) => sum + side, 0) / sides.length : NaN;
        };
        const priceOf = (row: Record<string, any>, field: string) => (
          marketType === 'fx' ? mid(row[`bid_${field}`], row[`ask_${field}`]) : parseFloat(row[field])
        );
        const seriesOf = (field: string): number[] => stockData.map((row: any) => priceOf(row, field)).reverse();
        const indicators = buildIndicators(
          { closes: seriesOf('close'), highs: seriesOf('high'), lows: seriesOf('low') },
          marketType === 'repo' ? [] : requestedIndicators,
        );

        // 过滤数据到用户请求的时间范围。截止日就是用户的截止日，所以第 0 行仍是最新一根
        if (requestedIndicators.length > 0) {
          stockData = filterDataToUserRange(stockData, userStartDate, userEndDate);
          console.log(`过滤到用户请求时间范围，剩余${stockData.length}条记录`);
        }

        // 生成市场类型标题
        const marketTitleMap: Record<string, string> = {
          'cn': 'A股',
          'us': '美股',
          'hk': '港股',
          'fx': '外汇',
          'futures': '期货',
          'fund': '基金',
          'repo': '债券逆回购',
          'convertible_bond': '可转债',
          'options': '期权'
        };

        // Tushare 各行情接口的 amount 原始单位不统一，按实际接口统一换算为“万”。
        const formatAmountWan = (val: any): string => {
          return formatTushareAmountWan(val, params.api_name);
        };
        
        // 格式化输出（根据不同市场类型构建表格格式）
        const titleSuffix = marketType === 'cn'
          ? (args.timeframe === 'weekly' ? '（周线）' : args.timeframe === 'monthly' ? '（月线）' : adjusted ? '（前复权）' : '（未复权：复权因子不完整）')
          : '';
        const tableColumns = columnsFor(marketType, args.timeframe);
        const documented = !['weekly', 'monthly'].includes(params.api_name);
        const cell = (row: Record<string, any>, field: string) => {
          if (!documented && field === 'vol') return normalizeStockBar(row).shares ?? 'N/A';
          if (!documented && field === 'amount') return normalizeStockBar(row).amountWan?.toFixed(2) ?? 'N/A';
          if (field === 'amount') return formatAmountWan(row.amount);
          return (row[field] ?? '') === '' ? 'N/A' : row[field]; // 0 是有效数值，只有缺失才显示 N/A
        };
        const headers = [...tableColumns.map(([, label]) => label), ...indicators.headers];
        const formattedData = [
          headers,
          headers.map(() => '--------'),
          ...stockData.map((row: any, index: number) => [...tableColumns.map(([field]) => cell(row, field)), ...indicators.cells(index)]),
        ].map((cells, index) => (index === 1 ? `|${cells.join('|')}|\n` : `| ${cells.join(' | ')} |\n`)).join('');

        // 收集股票代码并生成说明（仅对股票市场）
        let stockExplanation = '';
        if (['cn', 'us', 'hk'].includes(marketType)) {
          stockExplanation = await resolveStockCodes([args.code]);
        }
        
        return {
          content: [
            {
              type: "text",
              text: `# ${args.code} ${marketTitleMap[marketType]}行情数据${titleSuffix}\n\n${formattedData}${indicators.legend}${stockExplanation}`
            }
          ]
        };
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (error) {
      console.error("获取股票数据失败:", error);
      return stockDataFailure(error);
    }
  }
}; 
