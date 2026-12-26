import { marginTrade as implementation } from '../providers/tushare/tools/marginTrade.js';

export const marginTrade = {
  name: "margin_trade",
  description: "获取融资融券相关数据，支持多种数据类型：标的股票、交易汇总、交易明细、转融券汇总等",
  parameters: {
    type: "object",
    properties: {
      data_type: {
        type: "string",
        description: "数据类型，可选值：margin_secs(融资融券标的股票)、margin(融资融券交易汇总)、margin_detail(融资融券交易明细)、slb_len_mm(做市借券交易汇总，Tushare 已停止更新，只有历史数据)"
      },
      ts_code: {
        type: "string",
        description: "股票代码，如'000001.SZ'、'600000.SH'等。margin_detail 必填，margin_secs 和 slb_len_mm 可选；margin 是交易所汇总，不能填写"
      },
      start_date: {
        type: "string",
        description: "起始日期，格式YYYYMMDD，如'20240101'"
      },
      end_date: {
        type: "string",
        description: "结束日期，格式YYYYMMDD，如'20240131'（可选，默认为当前日期）"
      },
      exchange: {
        type: "string",
        description: "交易所代码，可选值：SSE(上海证券交易所)、SZSE(深圳证券交易所)、BSE(北京证券交易所)，用于margin_secs或margin汇总筛选"
      }
    },
    required: ["data_type", "start_date"]
  },
  run: implementation.run,
};
