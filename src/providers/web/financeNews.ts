import { removeDuplicates } from './dedupe.js';
import { searchBaiduNews } from './baiduNews.js';
import { NewsItem } from '../../tools/newsItem.js';
import { failed, invalidInput } from '../../utils/failure.js';

export const financeNews = {
  async run(args: { 
    query: string;
  }) {
    try {
      if (!args.query || args.query.trim().length === 0) {
        throw invalidInput('请填写 query，如“宁德时代”');
      }
      
      const query = args.query.trim();
      
      console.log(`开始搜索财经新闻，关键词: ${query}，使用有效的新闻接口`);
      
      const newsResults = await searchFinanceNews(query);
    
      if (newsResults.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `# ${query} 财经新闻搜索结果\n\n未找到相关财经新闻`
            }
          ]
        };
      }
    
      console.log(`搜索完成，共找到 ${newsResults.length} 条新闻`);
      
      // 简化返回格式，参考stock_data的格式
      const formattedNews = newsResults.map((news) => {
        return `${news.title}\n来源: ${news.source}  时间: ${news.publishTime}\n摘要: ${news.summary}${news.url ? `\n链接: ${news.url}` : ''}\n`;
      }).join('\n---\n\n');
      
      return {
        content: [
          {
            type: "text",
            text: `# ${query} 财经新闻搜索结果\n\n${formattedNews}`
          }
        ]
      };
    } catch (error) {
      console.error('搜索财经新闻时发生错误:', error);
      return failed(error, {
        content: [
          {
            type: "text",
            text: `# ${args.query || '财经新闻'} 搜索失败\n\n错误信息: ${error instanceof Error ? error.message : '未知错误'}`
          }
        ]
      });
    }
  }
};

async function searchFinanceNews(query: string): Promise<NewsItem[]> {
  const keywords = query.split(' ').filter(k => k.trim().length > 0);
  return removeDuplicates(await searchBaiduNews(keywords)).slice(0, 20); // 最多返回20条
}
