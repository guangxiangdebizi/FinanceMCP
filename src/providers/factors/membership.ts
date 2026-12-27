import { groupOf, type Constituent, type Membership } from '../../factors/evaluate.js';
import { isoDate } from '../openCatalog.js';
import { ProviderError } from '../types.js';
import { shownTime } from '../../quotes/table.js';
import type { Series } from '../../factors/kernels.js';

const dateField = { type: 'string', description: '市场当地日期 YYYY-MM-DD' };
const label = { type: 'string' };

export const MEMBERSHIP_FIELDS = {
  universe_mode: { type: 'string', enum: ['snapshot', 'rolling'], description: '默认取固定名单或一次快照。rolling 只使用调用方提供的完整成分历史、交易日历和 market。' },
  trading_dates: { type: 'array', items: dateField, description: '滚动模式：完整交易日历，按时间升序，含公式预热期；停牌日仍须列入。' },
  membership: {
    type: 'array', description: '滚动模式：每条为完整快照，不是增量。公布次日起可见且须已生效；未列入最新可见名单的代码不参加排名。不与 codes 或 universe 同用。',
    items: {
      type: 'object', required: ['published_on', 'effective_on', 'members'],
      properties: {
        published_on: dateField, effective_on: dateField,
        valid_through: { type: 'string', description: '可选，完整名单最后有效日（含）。过期后没有新名单的交易日为未知，不回退到旧名单。' },
        members: {
          type: 'array', items: {
            type: 'object', required: ['code'],
            properties: {
              code: label, industry: label, sector: label, subindustry: label,
              weight: { type: 'number', minimum: 0, maximum: 1, description: '指数权重（小数），仅为成员元数据，不改变分组等权。' },
            },
          },
        },
      },
    },
  },
};

interface Snapshot {
  readonly published_on: string;
  readonly effective_on: string;
  readonly valid_through?: string;
  readonly members: readonly Constituent[];
}

export interface HistoryInput {
  readonly universe_mode?: 'rolling' | 'snapshot';
  readonly membership?: readonly Snapshot[];
  readonly trading_dates?: readonly string[];
  readonly market?: string;
  readonly codes?: readonly string[];
  readonly universe?: string;
}

function day(value: string) {
  return isoDate(value).replaceAll('-', '');
}

function snapshot(record: Snapshot) {
  const seen = new Set<string>();
  if (!record.members.length) throw new ProviderError('invalid_input', '成分记录须提供完整的非空名单');
  const members = record.members.map(item => {
    const code = item.code.trim().toUpperCase();
    if (!code || seen.has(code)) throw new ProviderError('invalid_input', '成分代码不能为空或在同一快照内重复');
    seen.add(code);
    if (item.weight !== undefined && !(item.weight >= 0 && item.weight <= 1)) throw new ProviderError('invalid_input', '指数权重请用 0 到 1 的小数');
    return { code, industry: item.industry?.trim(), sector: item.sector?.trim(), subindustry: item.subindustry?.trim(), weight: item.weight };
  });
  const effective = day(record.effective_on);
  const through = record.valid_through === undefined ? undefined : day(record.valid_through);
  if (through && through < effective) throw new ProviderError('invalid_input', 'valid_through 不能早于 effective_on');
  return { effective, published: day(record.published_on), through, members };
}

export function historyFor(input: HistoryInput, start: string, end: string): { codes: string[]; membership: Membership } | undefined {
  if (input.universe_mode !== 'rolling') {
    if (input.membership || input.trading_dates) throw new ProviderError('invalid_input', '成分历史和交易日历须指定 universe_mode=rolling');
    return;
  }
  if (input.codes || input.universe || !input.market || !input.membership?.length || !input.trading_dates?.length) {
    throw new ProviderError('invalid_input', 'rolling 须提供 market、membership 和 trading_dates。不支持用固定名单或今日快照替代历史。');
  }
  const sessions = input.trading_dates.map(day);
  if (sessions.some((date, i) => i > 0 && date <= sessions[i - 1])) throw new ProviderError('invalid_input', '交易日历必须升序且不重复');
  const dates = sessions.filter(date => date <= end);
  if (!dates.some(date => date >= start)) throw new ProviderError('invalid_input', '检验区间内没有声明交易日');

  // A correction to an older effective date must not displace a newer reconstitution.
  const records = input.membership.map(snapshot).sort((a, b) => b.effective.localeCompare(a.effective) || b.published.localeCompare(a.published));
  if (records.some((r, i) => i > 0 && r.effective === records[i - 1].effective && r.published === records[i - 1].published)) {
    throw new ProviderError('invalid_input', '同一公布日和生效日不能有多份成分快照');
  }
  const selected: typeof records = [];
  const byDate = dates.map(date => {
    const current = records.find(r => r.effective <= date && r.published < date);
    // Check expiry *after* choosing the vintage, so an older open-ended list cannot reappear.
    if (!current || (current.through && date > current.through)) return -1;
    if (selected.at(-1) !== current) selected.push(current);
    return selected.length - 1;
  });
  if (!byDate.some((index, i) => index >= 0 && dates[i] >= start)) {
    throw new ProviderError('empty', '检验区间内没有已公布且有效的成分记录；不使用过期或未来名单');
  }
  // Only observed versions contribute codes; a future-only record cannot cause an upstream request.
  const codes = [...new Set(selected.flatMap(r => r.members.map(member => member.code)))];
  const snapshots = selected.map(({ members, ...vintage }) => {
    const positions = new Map(members.map(member => [member.code, member]));
    return { ...vintage, members: codes.map(code => positions.get(code) ?? null) };
  });
  return { codes, membership: { dates, byDate, snapshots } };
}

export function membershipNotes(history: Membership, close: readonly Series[], kept: readonly number[], from: number, groups: ReadonlySet<string>): string[] {
  const byRequest = new Map(kept.map((request, index) => [request, close[index]]));
  let [unknownDays, eligible, noClose, missingGroup, withWeight] = [0, 0, 0, 0, 0];
  const needed = [...groups];
  for (let date = from; date < history.dates.length; date += 1) {
    const snapshot = history.snapshots[history.byDate[date]];
    if (!snapshot) {
      unknownDays += 1;
      continue;
    }
    snapshot.members.forEach((member, index) => {
      if (!member) return;
      eligible += 1;
      if (member.weight !== undefined) withWeight += 1;
      if (!Number.isFinite(byRequest.get(index)?.[date])) noClose += 1;
      else if (needed.some(name => !groupOf(member, name))) missingGroup += 1;
    });
  }
  const spans: string[] = [];
  let first = from;
  for (let i = from; i < history.dates.length; i++) {
    if (history.byDate[i] < 0) continue;
    if (i === from || history.byDate[i - 1] < 0) first = i;
    if (i + 1 === history.dates.length || history.byDate[i + 1] < 0) {
      spans.push(shownTime(history.dates[first]) + ' 至 ' + shownTime(history.dates[i]));
    }
  }
  const initialGap = history.byDate.slice(from, from + unknownDays).every(index => index < 0);
  return [
    'rolling：仅依据传入的全量快照和交易日历，未经交易所核验。公布次日起可见且须已生效，沿用至到期或下次变更；调出只影响新信号，不强制平仓。',
    `成分覆盖 ${spans.join('、')}；${initialGap ? '此前' : '合计'} ${unknownDays} 个检验交易日名单未知，未参与。成员日 ${eligible}，缺收盘价 ${noClose}，有收盘价但缺所需行业 ${missingGroup}。非成员不入分母。`,
    ...(withWeight ? [`${withWeight} 个成员日提供指数权重，分组仍按等权计算。`] : []),
  ];
}
