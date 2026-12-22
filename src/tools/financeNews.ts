import { financeNews as implementation } from '../providers/web/financeNews.js';

export const financeNews = {
  name: "finance_news",
  description: "通过真正的搜索API获取主流财经媒体的新闻内容，支持单个或多个关键词智能搜索",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "搜索关键词，支持单个关键词如'药明康德'、'腾讯'，或多个关键词用空格分开如'美联储 加息'、'比特币 监管'等；使用双引号可保留精确短语，如'\"Federal Reserve\" inflation'。系统会智能搜索相关历史新闻"
      }
    },
    required: ["query"]
  },
  run: implementation.run,
};
