import { moneyFlow as implementation } from '../providers/tushare/tools/moneyFlow.js';

export const moneyFlow = {
  name: "money_flow",
  description: [
    "获取个股/大盘/板块的资金流向数据（主力、超大单、大单、中单、小单的净流入净额与净占比），以及沪深港通每日资金、持股和十大成交股。",
    "数据源与接口：",
    "1) 个股 → Tushare 标准接口 moneyflow（沪深A股主动买卖单统计，2000 积分可正式调取；个股无涨跌幅/净占比字段，输出会显示 N/A）。",
    "2) 大盘 → Tushare 东方财富接口 moneyflow_mkt_dc（6000 积分可正式调取）。",
    "3) 板块（行业/概念/地域）→ Tushare 东方财富接口 moneyflow_ind_dc（6000 积分可正式调取，板块代码形如 'BK0486.DC'）。",
    "4) 沪深港通 → moneyflow_hsgt / hk_hold / hsgt_top10（每日资金 / 持股明细 / 十大成交股）。2024-08-19 起交易所只公布北向成交总额，不再公布买入、卖出和净买入，所以之后只有北向成交额，没有北向净流入。",
    "5) 同花顺资金流 → moneyflow_ths / moneyflow_cnt_ths（个股与概念板块）。",
    "不填日期时，返回最近一个月（持股为最近一年）；不带代码的个股、板块、概念列表返回最近一个交易日。"
  ].join(" "),
  parameters: {
    type: "object",
    properties: {
      query_type: {
        type: "string",
        description: "查询类型：stock=个股，market=大盘，sector=板块，northbound=沪深港股通持股（带 ts_code）或当日十大成交股（不带 ts_code），hsgt_flow=沪深港通每日资金，stock_ths=同花顺个股资金流，concept_ths=同花顺概念板块资金流。默认根据ts_code自动判断"
      },
      ts_code: {
        type: "string",
        description: "股票代码或板块代码。个股形如 '000001.SZ'；东财板块代码带 .DC 后缀，形如 'BK0486.DC'（可先用 trade_date + query_type='sector' 查全板块列表以获取代码）。不填写且未指定 query_type 时查询大盘资金流向。"
      },
      start_date: {
        type: "string",
        description: "起始日期，格式为YYYYMMDD，如'20240901'"
      },
      end_date: {
        type: "string",
        description: "结束日期，格式为YYYYMMDD，如'20240930'"
      },
      content_type: {
        type: "string",
        description: "板块资金类型，仅在查询板块时有效。可选：行业、概念、地域"
      },
      trade_date: {
        type: "string",
        description: "单独查询某个交易日的数据，格式为YYYYMMDD，填写后忽略start_date和end_date。northbound 查十大成交股时必填；查A股持股请改用包含季度末的日期区间，2024-08-20 起按季度公布"
      }
    },
    required: []
  },
  run: implementation.run,
};
