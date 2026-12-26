import { recordResult } from '../../../toolResult.js';
import type { NewsItem } from '../../../tools/newsItem.js';
import { failed } from '../../../utils/failure.js';
import { callTushare } from '../client.js';

const DEFAULT_LIMIT = 100;
/** 接口文档：单次最大 1500 条新闻。 */
const MAX_LIMIT = 1500;

function normalizeText(text: string): string {
  return text.replace(/<[^>]+>/g, '').replace(/[\s\u3000]+/g, '').toLowerCase();
}

/**
 * Drops an item only when another one contains its whole text, so no fact is lost.
 * A similarity score cannot tell templated flashes apart: it merged the trading
 * halts of two funds and two different treasury issues.
 */
export function withoutRepeats<T extends { readonly title: string; readonly summary: string }>(items: readonly T[]): T[] {
  const texts = items.map(item => normalizeText(`${item.title}${item.summary}`));
  return items.filter((_item, index) => !texts.some((other, position) => (
    position !== index && other.includes(texts[index]) && (other !== texts[index] || position < index)
  )));
}

function formatShanghaiDateTime(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')} ` +
    `${value('hour')}:${value('minute')}:${value('second')}`;
}

/** 最近 24 小时的快讯，最新的在前。接口没有说明返回顺序，所以取全后再排序。 */
async function fetchLatestNews(limit: number): Promise<NewsItem[]> {
  const end = new Date();
  const start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
  const { data } = await callTushare(
    'news',
    { start_date: formatShanghaiDateTime(start), end_date: formatShanghaiDateTime(end), src: 'sina' },
    'datetime,content,title,channels',
  );
  return data
    .map(row => ({
      title: String(row.title ?? '').trim(),
      summary: String(row.content ?? '').trim(),
      url: '',
      source: 'Tushare',
      publishTime: String(row.datetime ?? '').trim(),
      keywords: [],
    }))
    .sort((a, b) => b.publishTime.localeCompare(a.publishTime))
    .slice(0, limit);
}

export const hotNews = {
  async run(args?: { limit?: number }) {
    try {
      const requested = typeof args?.limit === 'number' && Number.isFinite(args.limit) ? Math.floor(args.limit) : DEFAULT_LIMIT;
      const news = await fetchLatestNews(Math.min(MAX_LIMIT, Math.max(1, requested)));
      if (!news.length) {
        return recordResult('# 7x24 热点\n\n暂无数据：最近 24 小时没有快讯记录。', false);
      }

      const items = withoutRepeats(news);
      const repeated = news.length - items.length;
      const list = items.map(item => {
        const time = item.publishTime ? `[${item.publishTime}] ` : '';
        return `${time}${item.title ? `${item.title}\n` : ''}${item.summary}`.trim();
      }).join('\n---\n\n');
      const days = [...new Set(items.map(item => item.publishTime.split(' ')[0]).filter(Boolean))].sort();
      const footer = `\n\n—\n统计：共 ${items.length} 条${repeated ? `，已去掉 ${repeated} 条重复内容` : ''}；来源分布：Tushare: ${items.length}\n`
        + `日期：${days.join('、') || '未知'}\n数据来源：Tushare 新闻快讯 (<https://tushare.pro/document/2?doc_id=143>)`;
      return { content: [{ type: 'text', text: `# 7x24 热点\n\n${list}${footer}` }] };
    } catch (error) {
      return failed(error, { content: [{ type: 'text', text: `# 7x24 热点 获取失败\n\n错误: ${error instanceof Error ? error.message : '未知错误'}` }] });
    }
  }
};
