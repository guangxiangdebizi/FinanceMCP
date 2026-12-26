import { macroEcon as implementation } from '../providers/tushare/tools/macroEcon.js';
import { MACRO_INDICATORS } from '../utils/inputValidation.js';

export const macroEcon = {
  name: "macro_econ",
  description: "获取宏观经济数据，包括Shibor利率、LPR利率、GDP、CPI、PPI、货币供应量、PMI、社融数据、Shibor报价、Libor、Hibor等",
  parameters: {
    type: "object",
    properties: {
      indicator: {
        type: "string",
        enum: [...MACRO_INDICATORS],
        description: "指标类型，可选值：shibor(上海银行间同业拆放利率)、lpr(贷款市场报价利率)、gdp(国内生产总值，年初至该季度末的累计值)、cpi(居民消费价格指数)、ppi(工业生产者出厂价格指数)、cn_m(货币供应量)、cn_pmi(采购经理指数)、cn_sf(社会融资规模)、shibor_quote(Shibor银行报价数据)、libor(伦敦银行间同业拆借利率，2024-09-30 已停止发布)、hibor(香港银行间同业拆借利率)"
      },
      start_date: {
        type: "string",
        description: "起始日期，格式为YYYYMMDD，如'20230101'"
      },
      end_date: {
        type: "string",
        description: "结束日期，格式为YYYYMMDD，如'20230131'"
      }
    },
    required: ["indicator","start_date","end_date"]
  },
  run: implementation.run,
};
