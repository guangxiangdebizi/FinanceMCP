import { companyPerformance_hk as implementation } from '../providers/tushare/tools/companyPerformance_hk.js';

export const companyPerformance_hk = {
  name: "company_performance_hk",
  description: "获取港股上市公司综合表现数据，包括利润表、资产负债表、现金流量表等财务报表数据",
  parameters: {
    type: "object",
    properties: {
      ts_code: {
        type: "string",
        description: "港股代码，如'00700.HK'表示腾讯控股，'00939.HK'表示建设银行"
      },
      data_type: {
        type: "string",
        description: "数据类型：income(利润表)、balance(资产负债表)、cashflow(现金流量表)",
        enum: ["income", "balance", "cashflow"]
      },
      start_date: {
        type: "string",
        description: "报告期起始日期，格式为YYYYMMDD，如'20230101'"
      },
      end_date: {
        type: "string",
        description: "报告期结束日期，格式为YYYYMMDD，如'20231231'"
      },
      period: {
        type: "string",
        description: "特定报告期的截止日，格式为YYYYMMDD，如'20241231'。财年因公司而异，年报不一定截至12月31日，如阿里巴巴09988.HK的年报截至3月31日。指定此参数时将忽略start_date和end_date"
      },
      ind_name: {
        type: "string",
        description: "指定财务科目名称，如'营业额'、'毛利'、'除税后溢利'等，不指定则返回全部科目"
      }
    },
    required: ["ts_code", "data_type", "start_date", "end_date"]
  },
  run: implementation.run,
};
