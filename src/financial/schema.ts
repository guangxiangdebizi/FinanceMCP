import { STATEMENT_UNITS } from '../utils/units.js';
import { factCapabilities } from './facts.js';
import { GAPS } from './replay.js';

const field = (description: string) => ({ type: 'string', description });
const date = (description: string) => field(description + '，格式 YYYY-MM-DD');
const issuer = field('稳定主体 ID，不用简称或当前代码代替');
const security = field('稳定证券/股类 ID，每股指标必填');
const asOf = date('日终，包含当日');

export const fact = {
  type: 'object', additionalProperties: false,
  description: '调用方提供的 ' + factCapabilities.schema + ' 事实。raw 必须是原始十进制字符串；非 reported 不传 raw。',
  properties: {
    issuer, security, concept: field('规范科目 ID，同名不同义请区分'), standard: field('会计准则'),
    period: { type: 'string', enum: factCapabilities.periods },
    start: date('期间开始日，时点数不传'), end: date('期末日'),
    scope: { type: 'string', enum: factCapabilities.scopes },
    attribution: { type: 'string', enum: factCapabilities.attributions, description: '整体、归母或不适用' },
    unit: { type: 'string', enum: STATEMENT_UNITS, description: '金额单位仅表示倍率，不执行外汇换算' },
    currency: field('金额/每股金额必填，例如 USD、CNY'),
    state: { type: 'string', enum: factCapabilities.states }, raw: field('如 12.3000'),
    version: field('双方约定的同一报告版本 ID，未知则省略'), filed: date('可确认公开的日期'),
    observed: date('系统实际采集日'), source: field('来源 ID'),
    origin: field('底层数据生产者 ID，转售同源时应相同'), ref: field('来源记录定位符'),
  },
  required: ['issuer', 'concept', 'standard', 'period', 'end', 'scope', 'attribution', 'unit', 'state', 'source', 'ref'],
};

export const snapshotSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    as_of: asOf, observed_by: date('可选：当时已采集的记录才可见'),
    records: { type: 'array', minItems: 0, items: fact },
    expected_snapshot_id: field('复算时传入原 snapshot_id；不匹配或原件不可用时拒绝返回替代数值'),
    coverage: { type: 'array', description: '可选；按来源声明可重建的日终范围和已知缺口。指定 observed_by 时范围按采集日，否则按公开日。', items: {
      type: 'object', required: ['source'], additionalProperties: false, properties: {
        source: field('来源 ID'), from: date('覆盖起点'), through: date('覆盖终点'),
        ref: field('来源定位符，不含凭证'), issues: { type: 'array', items: { type: 'string', enum: GAPS } },
      },
    } },
  },
  required: ['as_of', 'records'],
};
