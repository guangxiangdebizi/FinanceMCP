import { moneyFlow as implementation } from '../providers/tushare/tools/moneyFlow.js';

export const moneyFlow = {
  name: "money_flow",
  description: [
    "获取个股/大盘/板块/北向资金的资金流向数据（主力、超大单、大单、中单、小单的净流入净额与净占比，以及沪深港通流量、港股通持股/沪深港通十大成交股）。",
    "数据源与接口：",
    "1) 个股 → Tushare 标准接口 moneyflow（沪深A股主动买卖单统计，2000 积分可正式调取；个股无涨跌幅/净占比字段，输出会显示 N/A）。",
    "2) 大盘 → Tushare 东方财富接口 moneyflow_mkt_dc（5000 积分可正式调取）。",
    "3) 板块（行业/概念/地域）→ Tushare 东方财富接口 moneyflow_ind_dc（6000 积分可正式调取，板块代码形如 'BK0486.DC'）。",
    "4) 北向资金 → moneyflow_hsgt / hk_hold / hsgt_top10（沪深港通每日资金流 / 港股通持股明细 / 沪深港通十大成交股）。",
    "5) 同花顺资金流 → moneyflow_ths / moneyflow_cnt_ths（个股与概念板块）。",
    "注意：大盘与板块接口为东财数据源，若 Token 积分未达门槛，Tushare 会限制为每小时/每日仅 2 次试用，此时会返回明确的访问受限提示。"
  ].join(" "),
  parameters: {
    type: "object",
    properties: {
      query_type: {
        type: "string",
        description: "查询类型：stock=个股，market=大盘，sector=板块，northbound=北向资金持股/十大成交，hsgt_flow=沪深港通每日资金流，stock_ths=同花顺个股资金流，concept_ths=同花顺概念板块资金流。默认根据ts_code自动判断"
      },
      ts_code: {
        type: "string",
        description: "股票代码或板块代码。个股形如 '000001.SZ'；东财板块代码带 .DC 后缀，形如 'BK0486.DC'（可先用 trade_date + query_type='sector' 查全板块列表以获取代码）。不填写则查询大盘资金流向。"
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
        description: "单独查询某个交易日的数据，格式为YYYYMMDD。northbound查询时为主要输入；其他类型填写则忽略start_date和end_date"
      }
    },
    required: []
  },
  run: implementation.run,
};
