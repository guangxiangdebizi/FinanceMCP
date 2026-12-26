import type { CatalogEntry } from './types.js';

/** A shared issuer, time window or verb is not evidence that the requested measure is available.
 * Match the subject of the request against the dataset, not its parameter descriptions. */
interface Subject {
  query: RegExp;
  dataset?: RegExp;
  titleOnly?: boolean;
}

const subjects: readonly Subject[] = [
  { query: /分红|派息|股息|红利/ }, { query: /报酬|薪资|薪酬|工资/ },
  { query: /回购/ }, { query: /质押/ }, { query: /解禁/ }, { query: /增减持|减持|增持/ },
  { query: /公司简介|公司概况|公司资料/ },
  { query: /资产负债表|利润表|现金流量表|财务报表/ },
  { query: /财务比率|净利率|毛利率|流动比率|速动比率|资产负债率|净资产收益率/i,
    dataset: /财务分析|财务比率|财务指标/, titleOnly: true },
  { query: /行业|产业/, dataset: /行业|产业/, titleOnly: true },
  { query: /新闻|资讯|舆情|报道/, dataset: /新闻|资讯|舆情|报道/, titleOnly: true },
  { query: /\b(?:SOFR|EFFR|OBFR)\b|联邦基金利率|隔夜利率/i, dataset: /政策利率|隔夜利率/, titleOnly: true },
  { query: /预测市场|隐含概率|赔率|概率|polymarket/i, dataset: /概率|预测市场|赔率|polymarket/i, titleOnly: true },
];

export function bySubject(query: string) {
  const normalized = query.normalize('NFKC');
  const relevant = subjects.filter(rule => rule.query.test(normalized));
  const score = (entry: CatalogEntry) => relevant.reduce((total, rule) => {
    const text = rule.titleOnly ? entry.title : entry.title + ' ' + entry.summary;
    return total + Number((rule.dataset ?? rule.query).test(text));
  }, 0);
  return (a: CatalogEntry, b: CatalogEntry) => score(b) - score(a);
}
