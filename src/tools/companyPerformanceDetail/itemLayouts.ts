/**
 * Balance sheet and cash flow layouts shared by Hong Kong and US statements.
 * The item names come from the official samples (doc_id=390, 391, 395, 396) and,
 * for banks and insurers, from the public statements of 00939.HK, 01299.HK, JPM
 * and AIG.
 */
import { amount, percentOf, type ItemReader, type KeyFigure, type Layout, type Market } from './itemStatement.js';

type Rules = ReadonlyArray<readonly [RegExp, number]>;

const byRules = (rules: Rules, fallback: number) => (item: string) => rules.find(([pattern]) => pattern.test(item))?.[1] ?? fallback;

const money = (title: string, value: number | undefined, market: Market): KeyFigure => [
  title, value === undefined ? undefined : amount(title, value, market),
];

const [ASSET, LIABILITY, EQUITY, REST] = [0, 1, 2, 3];

/** First match wins, so the names that would mislead a keyword stand first. */
const BALANCE_RULES: Rules = [
  // Totals across sections
  [/^净流动资产$|^总资产减|^总权益及|^权益及负债|^负债及股东权益/, REST],
  // Interests in associates are assets, and lending is an asset of a bank
  [/\(资产\)|-资产|(?:联营|合营)公司权益|客户贷款|贷款及垫款|贷款及租赁|买入返售/, ASSET],
  [/\(负债\)|-负债|卖出回购|证券回购|客户存款|保费储备|未来保单/, LIABILITY],
  [/权益|^净资产$|股本|普通股|优先股|溢利|留存收益|库存股|储备|公积金|综合收益|永久资本/, EQUITY],
  [/负债|应付|应交|预收|预提|借款|贷款|债务|债券|递延收入|拨备|拆入|透支|准备金|薪酬/, LIABILITY],
  [/资产|现金|资金|存款|存货|应收|应计|预付|投资|证券|物业|设备|土地使用权|在建工程|商誉|金融工具|贵金属|可收回|保单获得成本/, ASSET],
];

export const BALANCE_SHEET: Layout = {
  title: '资产负债表',
  sections: [
    { heading: '💰 资产部分', remark: '资产' },
    { heading: '📊 负债部分', remark: '负债' },
    { heading: '🏛️ 股东权益部分', remark: '权益' },
    { heading: '📎 其他科目', remark: '合计或未分类' },
  ],
  sectionOf: byRules(BALANCE_RULES, REST),
  figures(items: ItemReader, market: Market) {
    const assets = items.value('总资产', '资产合计', '资产总计', '资产总额');
    const liabilities = items.value('总负债', '负债合计', '负债总计', '负债总额');
    return [
      money('总资产', assets, market),
      money('总负债', liabilities, market),
      money('归母股东权益', items.value('股东权益', '归属于母公司股东权益'), market),
      money('股东权益合计(含少数股东)', items.value('总权益', '股东权益合计'), market),
      ['资产负债率', percentOf(liabilities, assets)],
      money('流动资产', items.value('流动资产合计'), market),
      money('现金及现金等价物', items.value('现金及现金等价物', '现金及等价物'), market),
    ];
  },
};

const [OPERATING, INVESTING, FINANCING, OTHER] = [0, 1, 2, 3];

const CASH_FLOW_RULES: Rules = [
  // Totals across activities, balances of cash and supplementary disclosures
  [/^融资前|^现金净额$|^现金及现金等价物|^期[初末间]|^汇率|^非运算|^(?:利息|所得税)支付$/, OTHER],
  // 加: and 减: lines reconcile profit with operating cash, whatever they mention
  [/^[加减]:|\(经营\)|经营|营运|^除税前|^净利润$/, OPERATING],
  [/\(投资\)|投资业务|投资活动|^投资支付|^收回投资|固定资产|无形资产|附属公司|资本支出|^存款减少|^债务偿还$/, INVESTING],
  [/\(融资\)|融资|筹资|股份|股息|股票期权|债券|借款|吸收投资|少数股权|限制(?:性现金|存款及现金)增加|税收优惠/, FINANCING],
  [/折旧|摊销|补偿费|递延|损益|减值|拨备|存货|应收|应付|预付|预收|预提|待摊|税项|贷款|存款/, OPERATING],
];

const CAPITAL_EXPENDITURE = ['购建固定资产', '购建无形资产及其他资产', '购买固定资产'];

/** Many issuers report two lines, and an outflow comes as a positive or a negative number. */
function capitalExpenditure(items: ItemReader): number | undefined {
  const total = items.value('资本支出');
  if (total !== undefined) return Math.abs(total);
  const lines = CAPITAL_EXPENDITURE.map(name => items.value(name)).filter(value => value !== undefined);
  return lines.length ? lines.reduce((sum, value) => sum + Math.abs(value), 0) : undefined;
}

export const CASH_FLOW: Layout = {
  title: '现金流量表',
  sections: [
    { heading: '💼 经营活动现金流', remark: '经营活动' },
    { heading: '📈 投资活动现金流', remark: '投资活动' },
    { heading: '🏦 筹资活动现金流', remark: '筹资活动' },
    { heading: '🔄 其他现金流项目', remark: '其他项目' },
  ],
  sectionOf: byRules(CASH_FLOW_RULES, OTHER),
  figures(items: ItemReader, market: Market) {
    const operating = items.value('经营业务现金净额', '经营活动产生的现金流量净额');
    const capex = capitalExpenditure(items);
    return [
      money('经营活动现金流净额', operating, market),
      money('投资活动现金流净额', items.value('投资业务现金净额', '投资活动产生的现金流量净额'), market),
      money('筹资活动现金流净额', items.value('融资业务现金净额', '筹资活动产生的现金流量净额'), market),
      money('现金净增加额', items.value('现金净额', '现金及现金等价物增加(减少)额', '现金及现金等价物净增加额'), market),
      money('期末现金余额', items.value('期末现金', '现金及现金等价物期末余额'), market),
      money('自由现金流', operating === undefined || capex === undefined ? undefined : operating - capex, market),
    ];
  },
};
