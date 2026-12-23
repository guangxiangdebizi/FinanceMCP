import { findMetric } from '../statementMetrics.js';

// 美股资产负债表数据格式化器

export interface UsBalanceItem {
  ts_code: string;
  end_date: string;
  ind_type: string;
  name: string;
  ind_name: string;
  ind_value: number;
  report_type: string;
}

// 格式化美股资产负债表数据
export function formatUsBalanceData(data: UsBalanceItem[], ts_code: string, dataType: string) {
  if (!data || data.length === 0) {
    return {
      content: [
        {
          type: "text",
          text: `# ${ts_code} 美股资产负债表数据\n\n❌ 未找到相关数据`
        }
      ]
    };
  }

  // 获取股票名称
  const stockName = data[0]?.name || ts_code;
  
  // 按报告期分组
  const groupedByPeriod = groupByPeriod(data);
  
  let content = `# ${stockName} (${ts_code}) 美股资产负债表数据\n\n`;
  
  // 按报告期展示数据
  for (const [period, items] of Object.entries(groupedByPeriod)) {
    const reportType = items[0]?.report_type || '未知';
    content += `## 📊 ${formatPeriod(period)} ${reportType}\n\n`;
    
    // 分类展示数据
    const categorizedData = categorizeBalanceItems(items);
    
    // 资产部分
    if (categorizedData.assets.length > 0) {
      content += `### 💰 资产部分\n\n`;
      content += `| 资产科目 | 金额(美元) | 备注 |\n`;
      content += `|---------|-----------|------|\n`;
      
      for (const item of categorizedData.assets) {
        const formattedValue = formatCurrency(item.ind_value);
        content += `| **${item.ind_name}** | ${formattedValue} | 资产 |\n`;
      }
      content += `\n`;
    }
    
    // 负债部分
    if (categorizedData.liabilities.length > 0) {
      content += `### 📊 负债部分\n\n`;
      content += `| 负债科目 | 金额(美元) | 备注 |\n`;
      content += `|---------|-----------|------|\n`;
      
      for (const item of categorizedData.liabilities) {
        const formattedValue = formatCurrency(item.ind_value);
        content += `| **${item.ind_name}** | ${formattedValue} | 负债 |\n`;
      }
      content += `\n`;
    }
    
    // 权益部分
    if (categorizedData.equity.length > 0) {
      content += `### 🏛️ 股东权益部分\n\n`;
      content += `| 权益科目 | 金额(美元) | 备注 |\n`;
      content += `|---------|-----------|------|\n`;
      
      for (const item of categorizedData.equity) {
        const formattedValue = formatCurrency(item.ind_value);
        content += `| **${item.ind_name}** | ${formattedValue} | 权益 |\n`;
      }
      content += `\n`;
    }
    
    // 添加关键指标分析
    content += generateBalanceKeyMetrics(items, period);
    content += `\n---\n\n`;
  }
  
  // 添加数据说明
  content += `\n## 📋 数据说明\n\n`;
  content += `- **数据来源**: Tushare美股财务数据\n`;
  content += `- **货币单位**: 美元(USD)\n`;
  content += `- **更新时间**: ${new Date().toLocaleDateString('zh-CN')}\n`;
  content += `- **数据条数**: ${data.length} 条财务科目数据\n`;

  return {
    content: [
      {
        type: "text",
        text: content
      }
    ]
  };
}

// 按报告期分组数据
function groupByPeriod(data: UsBalanceItem[]): { [period: string]: UsBalanceItem[] } {
  return data.reduce((groups, item) => {
    const period = item.end_date;
    if (!groups[period]) {
      groups[period] = [];
    }
    groups[period].push(item);
    return groups;
  }, {} as { [period: string]: UsBalanceItem[] });
}

// 格式化报告期显示
function formatPeriod(period: string): string {
  if (!period || period.length !== 8) return period;
  
  const year = period.substring(0, 4);
  const month = period.substring(4, 6);
  const day = period.substring(6, 8);
  
  if (month === '12' && day === '31') {
    return `${year}年年报`;
  } else if (month === '06' && day === '30') {
    return `${year}年中报`;
  } else if (month === '09' && day === '30') {
    return `${year}年三季报`;
  } else if (month === '03' && day === '31') {
    return `${year}年一季报`;
  } else {
    return `${year}-${month}-${day}`;
  }
}

// 格式化货币金额
function formatCurrency(value: number): string {
  if (value === null || value === undefined) return 'N/A';
  
  const absValue = Math.abs(value);
  let formatted: string;
  let unit: string;
  
  if (absValue >= 1e12) {
    formatted = (value / 1e12).toFixed(2);
    unit = '万亿';
  } else if (absValue >= 1e9) {
    formatted = (value / 1e9).toFixed(2);
    unit = '十亿';
  } else if (absValue >= 1e6) {
    formatted = (value / 1e6).toFixed(2);
    unit = '百万';
  } else if (absValue >= 1e3) {
    formatted = (value / 1e3).toFixed(2);
    unit = '千';
  } else {
    formatted = value.toFixed(2);
    unit = '';
  }
  
  return `$${formatted}${unit}`;
}

// 分类资产负债表项目
function categorizeBalanceItems(items: UsBalanceItem[]) {
  const assets: UsBalanceItem[] = [];
  const liabilities: UsBalanceItem[] = [];
  const equity: UsBalanceItem[] = [];
  
  for (const item of items) {
    const category = getBalanceCategory(item.ind_name);
    if (category === 'asset') {
      assets.push(item);
    } else if (category === 'liability') {
      liabilities.push(item);
    } else if (category === 'equity') {
      equity.push(item);
    }
  }
  
  return { assets, liabilities, equity };
}

// 获取资产负债表科目分类
function getBalanceCategory(indName: string): string {
  const assetKeywords = [
    '资产', '现金', '银行', '存款', '应收', '预付', '存货', '投资', 
    '物业', '设备', '无形资产', '商誉', '递延所得税资产', 'Cash', 
    'Assets', 'Inventory', 'Receivable', 'Investment'
  ];
  
  const liabilityKeywords = [
    '负债', '应付', '预收', '借款', '债务', '拨备', '税项负债',
    'Liabilities', 'Payable', 'Debt', 'Loan', 'Accrued'
  ];
  
  const equityKeywords = [
    '权益', '股本', '股东', '储备', '盈余', '资本', '少数股东',
    'Equity', 'Capital', 'Retained', 'Stockholder'
  ];
  
  for (const keyword of assetKeywords) {
    if (indName.includes(keyword)) return 'asset';
  }
  
  for (const keyword of liabilityKeywords) {
    if (indName.includes(keyword)) return 'liability';
  }
  
  for (const keyword of equityKeywords) {
    if (indName.includes(keyword)) return 'equity';
  }
  
  return 'other';
}

// 生成资产负债表关键指标分析
function generateBalanceKeyMetrics(items: UsBalanceItem[], period: string): string {
  const metrics: { [key: string]: number | null } = {};
  
  // 提取关键指标
  items.forEach(item => {
    metrics[item.ind_name] = item.ind_value;
  });
  
  let analysis = `### 📈 ${formatPeriod(period)} 关键财务指标\n\n`;
  
  // 总资产
  const totalAssets = findMetric(metrics, ['总资产', '资产合计', '资产总计', '资产总额']);
  if (totalAssets) {
    analysis += `- **总资产**: ${formatCurrency(totalAssets)}\n`;
  }
  
  // 总负债
  const totalLiabilities = findMetric(metrics, ['总负债', '负债合计', '负债总计', '负债总额']);
  if (totalLiabilities) {
    analysis += `- **总负债**: ${formatCurrency(totalLiabilities)}\n`;
  }
  
  // 净资产/股东权益
  const equity = findMetric(metrics, [
    '股东权益合计', '归属于母公司股东权益', '股东权益'
  ]);
  if (equity) {
    analysis += `- **股东权益**: ${formatCurrency(equity)}\n`;
  }
  
  // 资产负债率
  if (totalAssets && totalLiabilities) {
    const debtRatio = (totalLiabilities / totalAssets) * 100;
    analysis += `- **资产负债率**: ${debtRatio.toFixed(2)}%\n`;
  }
  
  // 流动资产
  const currentAssets = findMetric(metrics, ['流动资产合计']);
  if (currentAssets) {
    analysis += `- **流动资产**: ${formatCurrency(currentAssets)}\n`;
  }
  
  // 现金及现金等价物
  const cash = findMetric(metrics, [
    '现金及现金等价物'
  ]);
  if (cash) {
    analysis += `- **现金及现金等价物**: ${formatCurrency(cash)}\n`;
  }
  
  return analysis;
}
