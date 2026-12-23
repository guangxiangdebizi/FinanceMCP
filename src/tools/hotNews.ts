import { hotNews as implementation } from '../providers/tushare/tools/hotNews.js';

export const hotNews = {
  name: 'hot_news_7x24',
  description: '7x24热点：按当前数据源优先级获取最新新闻；Tushare 单次上限1500条，Twingly 单次上限250条',
  parameters: {
    type: 'object',
    properties: {
      limit: {
        type: 'number',
        description: '返回条数，默认100；Tushare 上限1500，Twingly 上限250，实际限制取决于当前首选数据源',
        minimum: 1,
        maximum: 1500
      }
    }
  },
  run: implementation.run,
};
