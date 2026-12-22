export const fundManagerByName = {
  name: "fund_manager_by_name",
  description: "根据基金经理姓名查询基金经理详细信息，包括管理的基金列表、个人背景、任职经历等",
  inputSchema: {
    type: "object" as const,
    properties: {
      name: {
        type: "string",
        description: "基金经理姓名，如'张凯'、'刘彦春'等"
      },
      ann_date: {
        type: "string",
        description: "公告日期，格式为YYYYMMDD，如'20230101'。用于限制查询的公告日期"
      }
    },
    required: ["name"]
  }
};
