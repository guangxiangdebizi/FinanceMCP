import { futuresData as implementation } from '../providers/tushare/tools/futuresData.js';

export const futuresData = {
  name: "futures_data",
  description: [
    "获取期货持仓数据（龙虎榜/席位持仓）。",
    "数据源：Tushare fut_holding 接口（期货公司持仓排名，只含上榜会员，合计不是全市场持仓量）。",
    "V2 范围：仅支持持仓/定位用例（holding）；期货基本信息（fut_basic）不在本版本范围内。",
    "需要 Tushare 积分：fut_holding 接口需 2000 积分。"
  ].join(" "),
  parameters: {
    type: "object",
    properties: {
      trade_date: {
        type: "string",
        description: "交易日期，格式为YYYYMMDD，如'20240101'。必填"
      },
      symbol: {
        type: "string",
        description: "期货品种或合约代码，如'IF'（沪深300股指期货）、'CU'（铜）、'RB'（螺纹钢）。不填则返回当日所有品种"
      },
      broker: {
        type: "string",
        description: "期货公司/席位名称，如'示例期货公司'（虚构示例，查询时请填写实际名称），取回排名后按名称筛选。不填则返回所有席位"
      }
    },
    required: ["trade_date"]
  },
  run: implementation.run,
};
