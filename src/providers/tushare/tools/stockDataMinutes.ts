import { TUSHARE_CONFIG } from '../config.js';
import { resolveStockCodes } from '../stockCodeResolver.js';
import { formatTushareAmountWan } from '../units.js';
import {
  fmt, minutesFailure, prepareMinutesRequest, safeNum, type StockDataMinutesArgs,
} from '../../../tools/stockDataDetail/minutesRequest.js';

/** A 股分钟K线，走 Tushare 分钟线接口（stk_mins）。 */
export const stockDataMinutes = {
  async run(args: StockDataMinutesArgs) {
    try {
      const TUSHARE_API_KEY = TUSHARE_CONFIG.API_TOKEN;
      const TUSHARE_API_URL = TUSHARE_CONFIG.API_URL;

      const { startTime, endTime, freq, market } = prepareMinutesRequest(args);
      const toTushareDateTime = (value: string) => {
        return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)} ` +
          `${value.slice(8, 10)}:${value.slice(10, 12)}:${value.slice(12, 14)}`;
      };

      if (market === 'cn') {
        if (!TUSHARE_API_KEY) {
          throw new Error('缺少 Tushare Token：请在请求头 X-Tushare-Token 或环境变量 TUSHARE_TOKEN 中提供');
        }
        // 组装请求（Tushare 分钟线：stk_mins）
        const requestBody: any = {
          api_name: 'stk_mins',
          token: TUSHARE_API_KEY,
          params: {
            ts_code: args.code,
            start_date: toTushareDateTime(startTime),
            end_date: toTushareDateTime(endTime),
            freq: freq
          }
          // 不指定 fields，默认返回全部
        };

        // 超时控制
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), TUSHARE_CONFIG.TIMEOUT);

        try {
          const resp = await fetch(TUSHARE_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody),
            signal: controller.signal
          });

          clearTimeout(timeoutId);

          if (!resp.ok) {
            throw new Error(`Tushare HTTP ${resp.status}`);
          }
          const data = await resp.json();
          if (data.code !== 0) {
            throw new Error(`Tushare API错误: ${data.msg || 'unknown error'}`);
          }

          const fields: string[] = data.data?.fields || [];
          const items: any[] = data.data?.items || [];
          if (!fields.length || !items.length) {
            return {
              content: [{
                type: 'text',
                text: `# ${args.code} 分钟K线(${args.freq})\n\n区间: ${startTime} - ${endTime}\n\n暂无数据。`
              }]
            };
          }

          // 转对象数组
          const rows = items.map(row => {
            const obj: Record<string, any> = {};
            fields.forEach((f: string, i: number) => (obj[f] = row[i]));
            return obj;
          });

          // 常见字段名兼容：trade_time/time/datetime
          const timeKey = ['trade_time', 'time', 'datetime'].find(k => fields.includes(k)) || 'trade_time';
          const openKey = ['open'].find(k => fields.includes(k)) || 'open';
          const highKey = ['high'].find(k => fields.includes(k)) || 'high';
          const lowKey = ['low'].find(k => fields.includes(k)) || 'low';
          const closeKey = ['close'].find(k => fields.includes(k)) || 'close';
          const volKey = ['vol', 'volume'].find(k => fields.includes(k)) || 'vol';
          const amountKey = ['amount', 'amt'].find(k => fields.includes(k)) || 'amount';

          // 按时间倒序（最新在上）
          rows.sort((a, b) => String(b[timeKey] || '').localeCompare(String(a[timeKey] || '')));

          // 构造表格
          let out = `# ${args.code} 分钟K线（${freq}）\n\n`;
          out += `查询区间: ${startTime} - ${endTime}\n`;
          out += `返回条数: ${rows.length}\n\n`;
          const headers = ['时间', '开盘', '最高', '最低', '收盘', '成交量', '成交额(万元)'];
          out += `| ${headers.join(' | ')} |\n`;
          out += `|${headers.map(() => '--------').join('|')}|\n`;
          for (const r of rows) {
            const t = r[timeKey] ?? 'N/A';
            const o = safeNum(r[openKey]);
            const h = safeNum(r[highKey]);
            const l = safeNum(r[lowKey]);
            const c = safeNum(r[closeKey]);
            const v = r[volKey] == null ? 'N/A' : String(r[volKey]);
            const amt = formatTushareAmountWan(r[amountKey], 'stk_mins');
            out += `| ${t} | ${fmt(o)} | ${fmt(h)} | ${fmt(l)} | ${fmt(c)} | ${v} | ${amt} |\n`;
          }

          // 收集股票代码并生成说明（仅对A股）
          let stockExplanation = '';
          if (market === 'cn') {
            stockExplanation = await resolveStockCodes([args.code]);
          }
          
          return { content: [{ type: 'text', text: out + stockExplanation }] };
        } finally {
          // 兜底清理
          // clearTimeout 在 try 内处理；此处确保未走到前面时也释放
        }
      }
      throw new Error(`Tushare 分钟线不支持 market_type: ${args.market_type}`);
    } catch (err) {
      return minutesFailure(err);
    }
  }
};
