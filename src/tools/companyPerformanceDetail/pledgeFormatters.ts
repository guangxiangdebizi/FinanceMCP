import { convertUnit, parseNumber } from '../../utils/units.js';

// 股权质押数据格式化器

// 格式化股权质押统计数据
export function formatPledgeStat(data: any[]): string {
  if (!data || data.length === 0) {
    return 'ℹ️ 暂无股权质押统计数据\n\n';
  }

  let output = '';

  // 按截止日期排序（最新在前）
  const sortedData = data.sort((a: any, b: any) => {
    const dateA = a.end_date || '00000000';
    const dateB = b.end_date || '00000000';
    return dateB.localeCompare(dateA);
  });

  // 最新数据概览
  const latestData = sortedData[0];
  output += `### 📊 最新质押概况\n\n`;
  output += `**截止日期**: ${formatDate(latestData.end_date)}\n`;
  output += `**质押次数**: ${latestData.pledge_count ?? 'N/A'} 次\n`;
  output += `**质押比例**: ${percentOf(latestData.pledge_ratio)}\n`;
  output += `**总股本**: ${sharesOf(latestData.total_share)}\n\n`;

  const unrested = parseNumber(latestData.unrest_pledge);
  const rested = parseNumber(latestData.rest_pledge);
  output += `**质押股份详情**:\n`;
  output += `- 无限售股质押: ${sharesOf(unrested)}\n`;
  output += `- 限售股质押: ${sharesOf(rested)}\n`;
  output += `- 质押股份合计: ${sharesOf(unrested === undefined || rested === undefined ? undefined : unrested + rested)}\n\n`;

  // 历史趋势分析
  output += `### 📈 质押趋势分析\n\n`;

  // 计算统计指标
  const statistics = (field: string, digits: number, unit: string) => {
    const values = sortedData.map(item => parseNumber(item[field])).filter(value => value !== undefined);
    const show = (value: number, decimals = digits) => (values.length ? `${value.toFixed(decimals)}${unit}` : 'N/A');
    return {
      max: show(Math.max(...values)),
      min: show(Math.min(...values)),
      average: show(values.reduce((sum, value) => sum + value, 0) / values.length, Math.max(digits, 1)),
    };
  };
  const ratios = statistics('pledge_ratio', 2, '%');
  const counts = statistics('pledge_count', 0, ' 次');

  output += `**质押比例统计**:\n`;
  output += `- 最高质押比例: ${ratios.max}\n`;
  output += `- 最低质押比例: ${ratios.min}\n`;
  output += `- 平均质押比例: ${ratios.average}\n\n`;

  output += `**质押次数统计**:\n`;
  output += `- 最多质押次数: ${counts.max}\n`;
  output += `- 最少质押次数: ${counts.min}\n`;
  output += `- 平均质押次数: ${counts.average}\n\n`;

  // 详细历史记录表格
  output += `### 📋 历史质押记录\n\n`;
  output += `| 截止日期 | 质押次数 | 质押比例(%) | 无限售股质押 | 限售股质押 | 总股本 |\n`;
  output += `|---------|---------|------------|------------|----------|--------|\n`;

  for (const item of sortedData.slice(0, 15)) { // 显示最近15条记录
    const endDate = formatDate(item.end_date);
    const pledgeCount = item.pledge_count ?? 'N/A';
    const pledgeRatio = parseNumber(item.pledge_ratio)?.toFixed(2) ?? 'N/A';
    const unrestPledge = sharesOf(item.unrest_pledge);
    const restPledge = sharesOf(item.rest_pledge);
    const totalShare = sharesOf(item.total_share);

    output += `| ${endDate} | ${pledgeCount} | ${pledgeRatio} | ${unrestPledge} | ${restPledge} | ${totalShare} |\n`;
  }

  if (sortedData.length > 15) {
    output += `\n*注: 仅显示最近15条记录，共${sortedData.length}条记录*\n`;
  }

  // 风险评估：没有质押比例就不评级
  const currentRatio = parseNumber(latestData.pledge_ratio);
  if (currentRatio === undefined) return `${output}\n`;
  output += `\n### ⚠️ 质押风险评估\n\n`;
  
  let riskLevel = '';
  let riskColor = '';
  if (currentRatio >= 50) {
    riskLevel = '高风险';
    riskColor = '🔴';
  } else if (currentRatio >= 30) {
    riskLevel = '中等风险';
    riskColor = '🟡';
  } else if (currentRatio >= 10) {
    riskLevel = '低风险';
    riskColor = '🟢';
  } else {
    riskLevel = '风险极低';
    riskColor = '🟢';
  }

  output += `**当前风险等级**: ${riskColor} ${riskLevel}\n`;
  output += `**风险说明**: `;
  
  if (currentRatio >= 50) {
    output += `质押比例超过50%，存在较高的强制平仓风险，需密切关注股价变动\n`;
  } else if (currentRatio >= 30) {
    output += `质押比例在30%-50%之间，存在一定风险，建议关注质押相关公告\n`;
  } else if (currentRatio >= 10) {
    output += `质押比例在10%-30%之间，风险相对较低，属于正常水平\n`;
  } else {
    output += `质押比例较低，风险很小，对股价影响有限\n`;
  }

  output += '\n';

  return output;
}

// 格式化股权质押明细数据
export function formatPledgeDetail(data: any[]): string {
  if (!data || data.length === 0) {
    return 'ℹ️ 暂无股权质押明细数据\n\n';
  }

  let output = '';

  // 按公告日期排序（最新在前）
  const sortedData = data.sort((a: any, b: any) => {
    const dateA = a.ann_date || '00000000';
    const dateB = b.ann_date || '00000000';
    return dateB.localeCompare(dateA);
  });

  // 统计概览
  output += `### 📊 质押明细概览\n\n`;
  
  // 统计未解押和已解押的记录
  const unreleased = sortedData.filter(item => item.is_release !== 'Y' && item.is_release !== '是');
  const released = sortedData.filter(item => item.is_release === 'Y' || item.is_release === '是');
  
  output += `**质押状态统计**:\n`;
  output += `- 总质押记录: ${sortedData.length} 条\n`;
  output += `- 未解押记录: ${unreleased.length} 条\n`;
  output += `- 已解押记录: ${released.length} 条\n\n`;

  // 按股东取最近一次公告：pledged_amount 是该股东当时的质押总数，各笔 pledge_amount 相加会重复计入已解押部分
  const holders = new Map<string, any[]>();
  for (const item of sortedData) {
    const name = item.holder_name || '未知股东';
    holders.set(name, [...(holders.get(name) ?? []), item]);
  }
  const ranked = [...holders].map(([name, records]) => {
    const latest = records.find(record => parseNumber(record.pledged_amount) !== undefined) ?? records[0];
    return {
      name,
      count: records.length,
      open: records.filter(record => record.is_release !== 'Y' && record.is_release !== '是').length,
      pledged: parseNumber(latest.pledged_amount),
      holding: parseNumber(latest.holding_amount),
    };
  }).sort((left, right) => (right.pledged ?? -1) - (left.pledged ?? -1)).slice(0, 10);

  output += `### 👥 主要质押股东\n\n`;
  output += `| 股东名称 | 质押次数 | 未解押次数 | 当前质押总数 | 持股总数 | 质押比例(%) |\n`;
  output += `|---------|---------|-----------|------------|---------|------------|\n`;
  for (const { name, count, open, pledged, holding } of ranked) {
    const ratio = pledged !== undefined && holding ? ((pledged / holding) * 100).toFixed(2) : 'N/A';
    output += `| ${name} | ${count} | ${open} | ${sharesOf(pledged)} | ${sharesOf(holding)} | ${ratio} |\n`;
  }

  output += '\n';

  // 未解押的质押明细
  if (unreleased.length > 0) {
    output += `### 🔒 未解押质押明细（最新${Math.min(10, unreleased.length)}条）\n\n`;
    output += `| 公告日期 | 股东名称 | 质押数量 | 质押开始 | 质押结束 | 占总股本(%) | 质押方 |\n`;
    output += `|---------|---------|---------|---------|---------|------------|--------|\n`;

    for (const item of unreleased.slice(0, 10)) {
      const annDate = formatDate(item.ann_date);
      const holderName = item.holder_name || '未知';
      const pledgeAmount = sharesOf(item.pledge_amount);
      const startDate = formatDate(item.start_date);
      const endDate = formatDate(item.end_date);
      const totalRatio = parseNumber(item.p_total_ratio)?.toFixed(4) ?? 'N/A';
      const pledgor = item.pledgor || '-';

      output += `| ${annDate} | ${holderName} | ${pledgeAmount} | ${startDate} | ${endDate} | ${totalRatio} | ${pledgor} |\n`;
    }

    if (unreleased.length > 10) {
      output += `\n*注: 共${unreleased.length}条未解押记录，仅显示最新10条*\n`;
    }
  }

  output += '\n';

  // 最近解押的质押明细
  const recentReleased = released.filter(item => item.release_date).slice(0, 5);
  if (recentReleased.length > 0) {
    output += `### 🔓 最近解押记录\n\n`;
    output += `| 解押日期 | 股东名称 | 质押数量 | 质押期间 | 质押方 |\n`;
    output += `|---------|---------|---------|---------|--------|\n`;

    for (const item of recentReleased) {
      const releaseDate = formatDate(item.release_date);
      const holderName = item.holder_name || '未知';
      const pledgeAmount = sharesOf(item.pledge_amount);
      const period = `${formatDate(item.start_date)} 至 ${formatDate(item.end_date)}`;
      const pledgor = item.pledgor || '-';

      output += `| ${releaseDate} | ${holderName} | ${pledgeAmount} | ${period} | ${pledgor} |\n`;
    }
  }

  output += '\n';

  return output;
}

/** Tushare 的质押股数单位是万股。 */
function sharesOf(value: unknown): string {
  const amount = parseNumber(value);
  return amount === undefined ? 'N/A' : `${formatNumber(convertUnit(amount, '万股', '股'))} 股`;
}

function percentOf(value: unknown): string {
  const ratio = parseNumber(value);
  return ratio === undefined ? 'N/A' : `${ratio.toFixed(2)}%`;
}

// 格式化日期显示
function formatDate(dateStr: string): string {
  if (!dateStr || dateStr === 'None' || dateStr === 'null') {
    return '-';
  }
  if (dateStr.length === 8) {
    return `${dateStr.substr(0,4)}-${dateStr.substr(4,2)}-${dateStr.substr(6,2)}`;
  }
  return dateStr;
}

// 格式化数字显示
function formatNumber(num: number): string {
  if (num >= 100000000) {
    return (num / 100000000).toFixed(2) + '亿';
  } else if (num >= 10000) {
    return (num / 10000).toFixed(2) + '万';
  } else {
    return num.toLocaleString();
  }
} 