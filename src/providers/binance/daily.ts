import {
  calculateMACD,
  calculateKDJ,
  calculateRSI,
  calculateBOLL,
  calculateSMA,
  parseIndicatorParams,
  formatIndicatorParams,
  filterDataToUserRange
} from '../../tools/stockDataDetail/index.js';
import { prepareStockDataRequest, stockDataFailure, type StockDataArgs } from '../../tools/stockDataDetail/request.js';
import { fetchKlines, parseBinanceSymbol } from './klines.js';

/** 加密货币日线（Binance），输出样式与其他市场的默认表格一致。 */
export async function runCryptoDaily(input: StockDataArgs) {
  try {
    const {
      args, requestedIndicators, userStartDate, userEndDate, actualStartDate,
    } = prepareStockDataRequest(input);
    console.log(`使用 Binance 获取加密资产 ${args.code} 的逐日K线 (OHLCV)`);

    // 日期与符号解析
    const toYMD = (d: Date): string => {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      return `${y}${m}${day}`;
    };
    const ymdToStartMs = (s: string): number => Date.UTC(parseInt(s.slice(0,4)), parseInt(s.slice(4,6)) - 1, parseInt(s.slice(6,8)), 0, 0, 0, 0);
    const ymdToEndMs = (s: string): number => Date.UTC(parseInt(s.slice(0,4)), parseInt(s.slice(4,6)) - 1, parseInt(s.slice(6,8)), 23, 59, 59, 999);

    const symbol = parseBinanceSymbol(args.code);
    const startYmd = requestedIndicators.length > 0 ? actualStartDate : userStartDate;
    const allKlines = await fetchKlines({
      symbol, interval: '1d', startMs: ymdToStartMs(startYmd), endMs: ymdToEndMs(userEndDate), maxPages: 100,
    });

    let stockData = allKlines.map(row => {
      const openTime = Number(row[0]);
      const d = toYMD(new Date(openTime));
      return {
        trade_date: d,
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        vol: Number(row[5])
      } as Record<string, any>;
    });
    // 若未请求技术指标，才在此处严格按用户区间过滤；
    // 若请求了技术指标，需保留扩展区间用于计算，稍后再截回用户区间
    if (requestedIndicators.length === 0) {
      stockData = stockData.filter(r => r.trade_date >= userStartDate && r.trade_date <= userEndDate);
    }
    stockData.sort((a, b) => b.trade_date.localeCompare(a.trade_date));
    console.log(`Binance 分页返回 共${allKlines.length} 根K线，过滤后 ${stockData.length} 条记录`);
    
    // 计算技术指标
    let indicators: Record<string, any> = {};
    if (requestedIndicators.length > 0) {
      let closes: number[] = stockData.map(d => parseFloat(d.close)).reverse();
      let highs: number[] = stockData.map(d => parseFloat(d.high)).reverse();
      let lows: number[] = stockData.map(d => parseFloat(d.low)).reverse();
      
      for (const indicator of requestedIndicators) {
        try {
          const { name, params } = parseIndicatorParams(indicator);
          switch (name) {
            case 'macd':
              if (params.length !== 3) throw new Error('MACD指标需要3个参数，格式：macd(快线,慢线,信号线)');
              indicators.macd = calculateMACD(closes, params[0], params[1], params[2]);
              break;
            case 'rsi':
              if (params.length !== 1) throw new Error('RSI指标需要1个参数，格式：rsi(周期)');
              indicators.rsi = calculateRSI(closes, params[0]);
              break;
            case 'kdj':
              if (params.length !== 3) throw new Error('KDJ指标需要3个参数，格式：kdj(9,3,3)');
              indicators.kdj = calculateKDJ(highs, lows, closes, params[0], params[1], params[2]);
              break;
            case 'boll':
              if (params.length !== 2) throw new Error('布林带指标需要2个参数，格式：boll(周期,标准差倍数)');
              indicators.boll = calculateBOLL(closes, params[0], params[1]);
              break;
            case 'ma':
              if (params.length !== 1) throw new Error('移动平均线需要1个参数，格式：ma(周期)');
              indicators[`ma${params[0]}`] = calculateSMA(closes, params[0]);
              break;
            default:
              throw new Error(`不支持的技术指标: ${name}`);
          }
        } catch (e) {
          console.error(`解析技术指标 ${indicator} 时出错:`, e);
          throw new Error(`技术指标参数错误: ${indicator}`);
        }
      }
      // 指标逆序以匹配最新在前
      Object.keys(indicators).forEach(key => {
        if (typeof indicators[key] === 'object' && indicators[key] !== null) {
          if (Array.isArray(indicators[key])) {
            indicators[key] = indicators[key].reverse();
          } else {
            Object.keys(indicators[key]).forEach(subKey => {
              if (Array.isArray(indicators[key][subKey])) {
                indicators[key][subKey] = indicators[key][subKey].reverse();
              }
            });
          }
        }
      });
      // 过滤到用户指定区间
      stockData = filterDataToUserRange(stockData, userStartDate, userEndDate);
      console.log(`过滤到用户请求时间范围，剩余${stockData.length}条记录`);
    }
    
    // 表格输出（走默认分支样式）
    const fieldNameMap: Record<string, string> = {
      'trade_date': '交易日期',
      'open': '开盘',
      'close': '收盘',
      'high': '最高', 
      'low': '最低',
      'vol': '成交量'
    };
    let formattedData = '';
    let indicatorData = '';
    if (stockData.length > 0) {
      const coreFields = ['trade_date', 'open', 'close', 'high', 'low', 'vol'];
      const availableFields = Object.keys(stockData[0]);
      const displayFields = coreFields.filter(field => availableFields.includes(field));
      const indicatorHeaders: string[] = [];
      const hasIndicators = Object.keys(indicators).length > 0;
      if (hasIndicators) {
        if (indicators.macd) indicatorHeaders.push('MACD_DIF', 'MACD_DEA', 'MACD');
        if (indicators.rsi) indicatorHeaders.push('RSI');
        if (indicators.kdj) indicatorHeaders.push('KDJ_K', 'KDJ_D', 'KDJ_J');
        if (indicators.boll) indicatorHeaders.push('BOLL_UP', 'BOLL_MID', 'BOLL_LOW');
        const maIndicators = Object.keys(indicators).filter(key => key.startsWith('ma') && key !== 'macd');
        maIndicators.forEach(ma => indicatorHeaders.push(ma.toUpperCase()));
      }
      const allHeaders = [
        ...displayFields.map(field => fieldNameMap[field] || field),
        ...indicatorHeaders
      ];
      formattedData = `| ${allHeaders.join(' | ')} |\n`;
      formattedData += `|${allHeaders.map(() => '--------').join('|')}|\n`;
      stockData.forEach((data: Record<string, any>, index: number) => {
        const basicRow = displayFields.map(field => data[field] ?? 'N/A');
        const indicatorRow: string[] = [];
        if (hasIndicators) {
          if (indicators.macd) {
            indicatorRow.push(
              isNaN(indicators.macd.dif[index]) ? 'N/A' : indicators.macd.dif[index].toFixed(4),
              isNaN(indicators.macd.dea[index]) ? 'N/A' : indicators.macd.dea[index].toFixed(4),
              isNaN(indicators.macd.macd[index]) ? 'N/A' : indicators.macd.macd[index].toFixed(4)
            );
          }
          if (indicators.rsi) indicatorRow.push(isNaN(indicators.rsi[index]) ? 'N/A' : indicators.rsi[index].toFixed(2));
          if (indicators.kdj) indicatorRow.push(
            isNaN(indicators.kdj.k[index]) ? 'N/A' : indicators.kdj.k[index].toFixed(2),
            isNaN(indicators.kdj.d[index]) ? 'N/A' : indicators.kdj.d[index].toFixed(2),
            isNaN(indicators.kdj.j[index]) ? 'N/A' : indicators.kdj.j[index].toFixed(2)
          );
          if (indicators.boll) indicatorRow.push(
            isNaN(indicators.boll.upper[index]) ? 'N/A' : indicators.boll.upper[index].toFixed(2),
            isNaN(indicators.boll.middle[index]) ? 'N/A' : indicators.boll.middle[index].toFixed(2),
            isNaN(indicators.boll.lower[index]) ? 'N/A' : indicators.boll.lower[index].toFixed(2)
          );
          const maIndicators = Object.keys(indicators).filter(key => key.startsWith('ma') && key !== 'macd');
          maIndicators.forEach(ma => {
            indicatorRow.push(isNaN(indicators[ma][index]) ? 'N/A' : indicators[ma][index].toFixed(2));
          });
        }
        const fullRow = [...basicRow, ...indicatorRow];
        formattedData += `| ${fullRow.join(' | ')} |\n`;
      });
    }
    if (Object.keys(indicators).length > 0) {
      indicatorData = `\n\n## 📊 技术指标说明\n`;
      const indicatorParams: Record<string, string> = {};
      for (const indicator of requestedIndicators) {
        try {
          const { name, params } = parseIndicatorParams(indicator);
          indicatorParams[name] = formatIndicatorParams(name, params);
        } catch {}
      }
      if (indicators.macd) indicatorData += `- **MACD${indicatorParams.macd || '(参数未知)'}**: DIF(快线)、DEA(慢线)、MACD(柱状图)\n`;
      if (indicators.rsi) indicatorData += `- **RSI${indicatorParams.rsi || '(参数未知)'}**: 相对强弱指标，范围0-100，>70超买，<30超卖\n`;
      if (indicators.kdj) indicatorData += `- **KDJ${indicatorParams.kdj || '(参数未知)'}**: 随机指标，K线、D线、J线，>80超买，<20超卖\n`;
      if (indicators.boll) indicatorData += `- **BOLL${indicatorParams.boll || '(参数未知)'}**: 布林带，上轨、中轨、下轨\n`;
      const maIndicators = Object.keys(indicators).filter(key => key.startsWith('ma') && key !== 'macd');
      if (maIndicators.length > 0) {
        maIndicators.forEach(ma => {
          const period = ma.replace('ma', '');
          indicatorData += `- **${ma.toUpperCase()}(${period})**: 移动平均线，常用判断趋势方向\n`;
        });
      }
    }
    return {
      content: [
        {
          type: "text",
          text: `# ${args.code} 加密货币行情数据\n\n${formattedData}${indicatorData}`
        }
      ]
    };
  } catch (error) {
    console.error("获取股票数据失败:", error);
    return stockDataFailure(error);
  }
}
