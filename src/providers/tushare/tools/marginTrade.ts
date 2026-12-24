import { convertUnit, parseNumber } from '../../../utils/units.js';
import { TUSHARE_CONFIG } from '../config.js';
import { failed } from '../../../utils/failure.js';

export const marginTrade = {
  async run(args: { 
    data_type: string;
    ts_code?: string;
    start_date: string;
    end_date?: string;
    exchange?: string;
  }) {
    try {
      console.log('融资融券数据查询参数:', args);
      
      const TUSHARE_API_KEY = TUSHARE_CONFIG.API_TOKEN;
      const TUSHARE_API_URL = TUSHARE_CONFIG.API_URL;
      
      if (!TUSHARE_API_KEY) {
        throw new Error('请配置TUSHARE_TOKEN环境变量');
      }

      let data;
      let formattedOutput;

      switch (args.data_type) {
        case 'margin_secs':
          // 融资融券标的（盘前更新）
          data = await fetchMarginSecs(args, TUSHARE_API_KEY, TUSHARE_API_URL);
          formattedOutput = formatMarginSecs(data, args);
          break;
          
        case 'margin':
          // 融资融券交易汇总
          data = await fetchMarginSummary(args, TUSHARE_API_KEY, TUSHARE_API_URL);
          formattedOutput = formatMarginSummary(data, args);
          break;
          
        case 'margin_detail':
          // 融资融券交易明细
          if (!args.ts_code) {
            throw new Error('融资融券交易明细查询需要提供股票代码(ts_code)');
          }
          data = await fetchMarginDetail(args, TUSHARE_API_KEY, TUSHARE_API_URL);
          formattedOutput = formatMarginDetail(data, args);
          break;
          
        case 'slb_len_mm':
          // 做市借券交易汇总
          data = await fetchSlbLenMm(args, TUSHARE_API_KEY, TUSHARE_API_URL);
          formattedOutput = formatSlbLenMm(data, args);
          break;
          
        default:
          throw new Error(`不支持的数据类型: ${args.data_type}`);
      }

      if (!data || data.length === 0) {
        throw new Error(`未找到相关融资融券数据`);
      }
      
      return {
        content: [{ type: "text", text: formattedOutput }]
      };

    } catch (error) {
      console.error('融资融券数据查询错误:', error);
      return failed(error, {
        content: [{ 
          type: "text", 
          text: `查询融资融券数据时发生错误: ${error instanceof Error ? error.message : '未知错误'}` 
        }]
      });
    }
  }
};

// 1. 融资融券标的（盘前更新）
async function fetchMarginSecs(
  args: any,
  apiKey: string,
  apiUrl: string
) {
  const params = {
    api_name: "margin_secs",
    token: apiKey,
    params: {
      ...(args.ts_code && { ts_code: args.ts_code }),
      start_date: args.start_date,
      ...(args.end_date && { end_date: args.end_date }),
      ...(args.exchange && { exchange: args.exchange })
    },
    fields: "trade_date,ts_code,name,exchange"
  };

  return await callTushareAPI(params, apiUrl, 'margin_secs');
}

// 2. 融资融券交易汇总
async function fetchMarginSummary(
  args: any,
  apiKey: string,
  apiUrl: string
) {
  const params = {
    api_name: "margin",
    token: apiKey,
    params: {
      start_date: args.start_date,
      ...(args.end_date && { end_date: args.end_date }),
      ...(args.exchange && { exchange_id: args.exchange })
    },
    fields: "trade_date,exchange_id,rzye,rzmre,rzche,rqye,rqmcl,rzrqye,rqyl"
  };

  return await callTushareAPI(params, apiUrl, 'margin');
}

// 3. 融资融券交易明细
async function fetchMarginDetail(
  args: any,
  apiKey: string,
  apiUrl: string
) {
  const params = {
    api_name: "margin_detail",
    token: apiKey,
    params: {
      ts_code: args.ts_code,
      start_date: args.start_date,
      ...(args.end_date && { end_date: args.end_date })
    },
    fields: "trade_date,ts_code,rzye,rzmre,rqye,rqmcl,rzrqye"
  };

  return await callTushareAPI(params, apiUrl, 'margin_detail');
}

// 4. 做市借券交易汇总
async function fetchSlbLenMm(
  args: any,
  apiKey: string,
  apiUrl: string
) {
  const params = {
    api_name: "slb_len_mm",
    token: apiKey,
    params: {
      ...(args.ts_code && { ts_code: args.ts_code }),
      start_date: args.start_date,
      ...(args.end_date && { end_date: args.end_date })
    },
    fields: "trade_date,ts_code,name,ope_inv,lent_qnt,cls_inv,end_bal"
  };

  return await callTushareAPI(params, apiUrl, 'slb_len_mm');
}

// 通用API调用函数
async function callTushareAPI(params: any, apiUrl: string, apiName: string) {
  console.log(`请求${apiName}数据，参数:`, params.params);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TUSHARE_CONFIG.TIMEOUT);

  try {
    const response = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(params),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`Tushare API请求失败: ${response.status}`);
    }

    const data = await response.json();

    if (data.code !== 0) {
      throw new Error(`Tushare API错误: ${data.msg}`);
    }

    if (!data.data || !data.data.items || data.data.items.length === 0) {
      return [];
    }

    const fieldsArray = data.data.fields;
    const resultData = data.data.items.map((item: any) => {
      const result: Record<string, any> = {};
      fieldsArray.forEach((field: string, index: number) => {
        result[field] = item[index];
      });
      return result;
    });

    console.log(`成功获取到${resultData.length}条${apiName}数据记录`);
    return resultData;

  } catch (error) {
    clearTimeout(timeoutId);
    throw error;
  }
}

// 格式化融资融券标的数据
function formatMarginSecs(data: any[], args: any): string {
  let output = `# 📋 融资融券标的股票列表\n\n`;
  
  output += `📅 查询期间: ${args.start_date}`;
  if (args.end_date) {
    output += ` ~ ${args.end_date}`;
  }
  output += `\n`;
  
  if (args.exchange) {
    output += `🏛️ 交易所: ${getExchangeName(args.exchange)}\n`;
  }
  output += `📊 标的数量: ${data.length}只\n\n`;

  if (data.length === 0) {
    output += `ℹ️ 暂无融资融券标的数据\n\n`;
    return output;
  }

  // 按交易所分组统计
  const exchangeStats: Record<string, number> = {};
  data.forEach(item => {
    const exchange = item.exchange || '未知';
    exchangeStats[exchange] = (exchangeStats[exchange] || 0) + 1;
  });

  output += `## 📈 按交易所统计\n\n`;
  output += `| 交易所 | 标的数量 | 占比 |\n`;
  output += `|--------|----------|------|\n`;
  Object.entries(exchangeStats).forEach(([exchange, count]) => {
    const percentage = ((count / data.length) * 100).toFixed(2);
    output += `| ${getExchangeName(exchange)} | ${count}只 | ${percentage}% |\n`;
  });

  // 显示详细列表（前50个）
  const displayData = data.slice(0, 50);
  output += `\n## 📋 详细标的列表 (前${displayData.length}条)\n\n`;
  output += `| 代码 | 名称 | 交易所 | 交易日期 |\n`;
  output += `|------|------|--------|----------|\n`;

  displayData.forEach(item => {
    output += `| ${item.ts_code} | ${item.name} | ${getExchangeName(item.exchange)} | ${item.trade_date} |\n`;
  });

  if (data.length > 50) {
    output += `\n*显示前50条记录，共${data.length}条数据*\n`;
  }

  return output;
}

// 格式化融资融券交易汇总数据
function formatMarginSummary(data: any[], args: any): string {
  const scope = args.exchange ? `${getExchangeName(args.exchange)} ` : '';
  let output = `# 💰 ${scope}融资融券交易汇总\n\n`;
  output += `📅 查询期间: ${args.start_date} ~ ${args.end_date}\n`;
  output += `📊 数据条数: ${data.length}条\n\n`;

  if (data.length === 0) {
    output += `ℹ️ 暂无融资融券交易汇总数据\n\n`;
    return output;
  }

  // 接口按交易所分行返回，先按日期合并，日均和“最新”才是全市场口径
  const FIELDS = ['rzye', 'rzmre', 'rzche', 'rqye', 'rqmcl', 'rqyl', 'rzrqye'] as const;
  type Day = { date: string; exchanges: string[] } & Record<(typeof FIELDS)[number], number | undefined>;
  const byDate = new Map<string, any[]>();
  for (const item of data) byDate.set(item.trade_date, [...(byDate.get(item.trade_date) ?? []), item]);
  const days = [...byDate].sort(([left], [right]) => right.localeCompare(left)).map(([date, rows]) => ({
    date,
    exchanges: rows.map(row => getExchangeName(row.exchange_id)),
    ...Object.fromEntries(FIELDS.map(field => [field, sumOf(rows.map(row => row[field]))])),
  }) as Day);
  const latest = days[0];

  output += `## 📈 最新数据概览 (${latest.date})\n\n`;
  output += `| 项目 | 金额/数量 | 说明 |\n`;
  output += `|------|----------|------|\n`;
  output += `| 🏛️ 交易所 | ${latest.exchanges.join('、')} | 各交易所合计 |\n`;
  output += `| 💼 融资余额 | ${withUnit(latest.rzye, '元')} | 当日融资买入后的余额 |\n`;
  output += `| 📊 融券余额 | ${withUnit(latest.rqye, '元')} | 当日融券卖出后的余额 |\n`;
  output += `| 📦 融券余量 | ${withUnit(latest.rqyl, '股')} | 当日融券余量 |\n`;
  output += `| 💰 融资融券余额 | ${withUnit(latest.rzrqye, '元')} | 融资余额 + 融券余额 |\n\n`;

  output += `## 📊 期间统计汇总（${days.length} 个交易日）\n\n`;
  output += `| 项目 | 累计金额/数量 | 日均金额/数量 |\n`;
  output += `|------|-------------|-------------|\n`;
  for (const [label, field, unit] of [['💵 融资买入额', 'rzmre', '元'], ['💸 融资偿还额', 'rzche', '元'], ['📈 融券卖出量', 'rqmcl', '股']] as const) {
    const values = days.map(day => day[field]).filter(value => value !== undefined);
    const total = sumOf(values);
    output += `| ${label} | ${withUnit(total, unit)} | ${withUnit(total === undefined ? undefined : total / values.length, unit)} |\n`;
  }

  const shown = days.slice(0, 10);
  output += `\n## 📋 详细交易记录 (最近${shown.length}个交易日)\n\n`;
  output += `| 交易日期 | 交易所 | 融资余额(万元) | 融资买入(万元) | 融资偿还(万元) | 融券余额(万元) | 融券卖出量(股) | 融券余量(股) | 两融余额(万元) |\n`;
  output += `|---------|--------|--------------|--------------|--------------|--------------|---------------|-------------|--------------|\n`;
  for (const day of shown) {
    output += `| ${day.date} | ${day.exchanges.join('、')} | ${toWan(day.rzye)} | ${toWan(day.rzmre)} | ${toWan(day.rzche)} | ${toWan(day.rqye)} | ${formatNumber(day.rqmcl)} | ${formatNumber(day.rqyl)} | ${toWan(day.rzrqye)} |\n`;
  }

  return output;
}

// 格式化融资融券交易明细数据
function formatMarginDetail(data: any[], args: any): string {
  let output = `# 📊 ${args.ts_code} 融资融券交易明细\n\n`;
  output += `📅 查询期间: ${args.start_date} ~ ${args.end_date}\n`;
  output += `📊 数据条数: ${data.length}条\n\n`;

  if (data.length === 0) {
    output += `ℹ️ 暂无融资融券交易明细数据\n\n`;
    return output;
  }

  const sortedData = data.sort((a, b) => b.trade_date.localeCompare(a.trade_date));

  // 显示详细明细表格
  const displayData = sortedData.slice(0, 20);
  output += `## 📋 交易明细记录 (最近${displayData.length}个交易日)\n\n`;
  output += `| 交易日期 | 融资余额(万元) | 融资买入(万元) | 融券余额(万元) | 融券卖出量 | 融资融券余额(万元) |\n`;
  output += `|---------|--------------|--------------|--------------|----------|----------------|\n`;

  displayData.forEach(item => {
    const rzye = toWan(item.rzye);
    const rzmre = toWan(item.rzmre);
    const rqye = toWan(item.rqye);
    const rqmcl = formatNumber(item.rqmcl);
    const rzrqye = toWan(item.rzrqye);
    
    output += `| ${item.trade_date} | ${rzye} | ${rzmre} | ${rqye} | ${rqmcl} | ${rzrqye} |\n`;
  });

  if (sortedData.length > 20) {
    output += `\n*显示最近20条记录，共${sortedData.length}条数据*\n`;
  }

  return output;
}

// 格式化做市借券交易汇总数据
function formatSlbLenMm(data: any[], args: any): string {
  let output = `# 🏦 做市借券交易汇总\n\n`;
  
  output += `📅 查询期间: ${args.start_date}`;
  if (args.end_date) {
    output += ` ~ ${args.end_date}`;
  }
  output += `\n`;
  
  if (args.ts_code) {
    output += `📈 股票代码: ${args.ts_code}\n`;
  }
  output += `📊 数据条数: ${data.length}条\n\n`;

  if (data.length === 0) {
    output += `ℹ️ 暂无做市借券交易数据\n\n`;
    return output;
  }

  const sortedData = data.sort((a, b) => b.trade_date.localeCompare(a.trade_date));

  // 余量和余额是时点数，只能取首末两天；融出数量是流量，可以累加
  const lastDate = sortedData[0].trade_date;
  const firstDate = sortedData[sortedData.length - 1].trade_date;
  const on = (date: string, field: string) => sumOf(sortedData.filter(item => item.trade_date === date).map(item => item[field]));

  output += `## 📊 汇总统计\n\n`;
  output += `| 项目 | 数量/金额 |\n`;
  output += `|------|----------|\n`;
  output += `| 📦 期初余量（${firstDate}） | ${withUnit(on(firstDate, 'ope_inv'), '万股')} |\n`;
  output += `| 🔄 期间融出数量 | ${withUnit(sumOf(sortedData.map(item => item.lent_qnt)), '万股')} |\n`;
  output += `| 📦 期末余量（${lastDate}） | ${withUnit(on(lastDate, 'cls_inv'), '万股')} |\n`;
  output += `| 💰 期末余额（${lastDate}） | ${withUnit(on(lastDate, 'end_bal'), '万元')} |\n\n`;

  // 详细记录表格
  const displayData = sortedData.slice(0, 15);
  output += `## 📋 详细交易记录 (前${displayData.length}条)\n\n`;
  output += `| 交易日期 | 股票代码 | 股票名称 | 期初余量(万股) | 融出数量(万股) | 期末余量(万股) | 期末余额(万元) |\n`;
  output += `|---------|----------|----------|--------------|--------------|--------------|----------------|\n`;

  displayData.forEach(item => {
    const opeInv = parseNumber(item.ope_inv)?.toFixed(2) ?? 'N/A';
    const lentQnt = item.lent_qnt ? parseFloat(item.lent_qnt).toFixed(2) : '-';
    const clsInv = parseNumber(item.cls_inv)?.toFixed(2) ?? 'N/A';
    const endBal = parseNumber(item.end_bal)?.toFixed(2) ?? 'N/A';
    
    output += `| ${item.trade_date} | ${item.ts_code} | ${item.name} | ${opeInv} | ${lentQnt} | ${clsInv} | ${endBal} |\n`;
  });

  if (sortedData.length > 15) {
    output += `\n*显示前15条记录，共${sortedData.length}条数据*\n`;
  }

  // 数据说明
  output += `\n## 📝 数据说明\n\n`;
  output += `- **期初余量**: 交易日开始时的借券余量\n`;
  output += `- **融出数量**: 当日新增的借券数量\n`;
  output += `- **期末余量**: 交易日结束时的借券余量\n`;
  output += `- **期末余额**: 期末借券余量对应的市值金额\n`;

  return output;
}

// 辅助函数
function getExchangeName(exchange: string): string {
  const exchangeMap: Record<string, string> = {
    'SSE': '上交所',
    'SZSE': '深交所', 
    'BSE': '北交所',
    '上交所': '上交所',
    '深交所': '深交所',
    '北交所': '北交所'
  };
  return exchangeMap[exchange] || exchange;
}

/** 任何一项缺失都不当作 0；全部缺失时结果也缺失。 */
function sumOf(values: readonly unknown[]): number | undefined {
  const numbers = values.map(parseNumber).filter(value => value !== undefined);
  return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) : undefined;
}

function toWan(value: unknown): string {
  const yuan = parseNumber(value);
  return yuan === undefined ? 'N/A' : convertUnit(yuan, '元', '万元').toFixed(2);
}

/** 大数换成万或亿；原单位已经带“万”时先还原，避免出现“3.2万万股”。 */
function withUnit(value: unknown, unit: '元' | '股' | '万元' | '万股'): string {
  const number = parseNumber(value);
  if (number === undefined) return 'N/A';
  const base = unit.endsWith('元') ? '元' : '股';
  return `${formatNumber(convertUnit(number, unit, base))}${base}`;
}

function formatNumber(value: unknown): string {
  const number = parseNumber(value);
  if (number === undefined) return 'N/A';
  if (Math.abs(number) >= 1e8) return `${Number((number / 1e8).toFixed(2))}亿`;
  if (Math.abs(number) >= 1e4) return `${Number((number / 1e4).toFixed(2))}万`;
  return number.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}
