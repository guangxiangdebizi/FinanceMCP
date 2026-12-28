import { groupOf, TRADING_STATES, type TradingState, type Constituent, type Membership } from '../../factors/evaluate.js';
import { isoDate } from '../openCatalog.js';
import { ProviderError } from '../types.js';
import { shownTime } from '../../quotes/table.js';
import type { Series } from '../../factors/kernels.js';

const dateField = { type: 'string', description: '市场当地日期 YYYY-MM-DD' };
const label = { type: 'string' };

export const MEMBERSHIP_FIELDS = {
  universe_mode: { type: 'string', enum: ['snapshot', 'rolling'], description: '默认取固定名单或一次快照。rolling 只使用调用方提供的完整成分历史、交易日历和 market。' },
  trading_dates: { type: 'array', items: dateField, description: '滚动模式：完整交易日历，按时间升序，含公式预热期；停牌日仍须列入。' },
  trading_status: {
    type: 'array', description: '滚动模式可选。按代码提供全日交易状态，含预热和调出后的退出期。传入后仅 active 可用，缺档为 unknown；省略则沿用行情推断。仅接受当日收盘前已知的全日状态。',
    items: {
      type: 'object', required: ['code', 'state', 'effective_on', 'published_on'],
      properties: {
        code: label, state: { type: 'string', enum: [...TRADING_STATES] },
        published_on: dateField, effective_on: dateField,
        valid_through: { type: 'string', description: '有效期末（含）。省略仅限生效当日；delisted 为终止状态，不能填结束日。' },
      },
    },
  },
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

interface DatedInput {
  readonly published_on: string;
  readonly effective_on: string;
  readonly valid_through?: string;
}

interface Snapshot extends DatedInput {
  readonly members: readonly Constituent[];
}

interface Status extends DatedInput {
  readonly code: string;
  readonly state: TradingState;
}

export interface HistoryInput {
  readonly universe_mode?: 'rolling' | 'snapshot';
  readonly membership?: readonly Snapshot[];
  readonly trading_dates?: readonly string[];
  readonly trading_status?: readonly Status[];
  readonly market?: string;
  readonly codes?: readonly string[];
  readonly universe?: string;
}

function day(value: string) {
  return isoDate(value).replaceAll('-', '');
}

function vintage(record: DatedInput) {
  const effective = day(record.effective_on);
  const through = record.valid_through === undefined ? undefined : day(record.valid_through);
  if (through && through < effective) throw new ProviderError('invalid_input', 'valid_through 不能早于 effective_on');
  return { effective, published: day(record.published_on), through };
}

/** A later disclosure of an older event must not supersede a newer effective event.
 * Check expiry only after selection: an old long-lived state cannot reappear in a gap. */
function timeline<T extends ReturnType<typeof vintage>>(records: T[], dates: string[], sameDay: boolean): (T | undefined)[] {
  // At equal calendar dates, process previously announced changes before today's deferred disclosures.
  const visible = (r: T) => Math.max(Number(r.effective), Number(r.published) + (sameDay ? 0 : 0.5));
  const compare = (a: T, b: T) => a.effective.localeCompare(b.effective) || a.published.localeCompare(b.published);
  records.sort((a, b) => visible(a) - visible(b) || compare(a, b));
  if (records.some((r, i) => i > 0 && !compare(r, records[i - 1]))) {
    throw new ProviderError('invalid_input', '同一公布日和生效日不能有多份成分快照或同一代码的多条交易状态');
  }
  let cursor = 0;
  let current: T | undefined;
  return dates.map(date => {
    while (cursor < records.length) {
      const next = records[cursor];
      if (visible(next) > Number(date)) break;
      cursor++;
      if (!current || compare(current, next) < 0) current = next;
    }
    return current?.through && current.through < date ? undefined : current;
  });
}

function tradingHistory(records: readonly Status[], dates: string[], codes: string[]) {
  if (!records.length) throw new ProviderError('invalid_input', 'trading_status 不能为空；未提供时请省略该参数');
  const byCode = new Map(codes.map(code => [code, [] as (ReturnType<typeof vintage> & { state: TradingState })[]]));
  for (const record of records) {
    const code = record.code.trim().toUpperCase();
    if (!code || !TRADING_STATES.includes(record.state)) throw new ProviderError('invalid_input', 'trading_status 代码或状态无效');
    const item = vintage(record);
    if (record.state === 'delisted') {
      if (item.through) throw new ProviderError('invalid_input', 'delisted 不支持 valid_through；代码重复使用须拆分为不同证券');
    } else item.through ??= item.effective;
    byCode.get(code)?.push({ ...item, state: record.state });
  }
  return codes.map(code => {
    const history = byCode.get(code)!;
    // A terminal event can predate the very first requested session.
    const terminal = history.reduce((first, r) => r.state === 'delisted'
      ? Math.min(first, Math.max(Number(r.effective), Number(r.published))) : first, Infinity);
    return timeline(history, dates, true).map((item, index) => {
      if (Number(dates[index]) >= terminal && item?.state !== 'delisted') {
        throw new ProviderError('invalid_input', '退市后不能恢复同一证券的交易状态；请检查代码复用');
      }
      return item?.state ?? 'unknown';
    });
  });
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
  return { ...vintage(record), members };
}

export function historyFor(input: HistoryInput, start: string, end: string): { codes: string[]; membership: Membership } | undefined {
  if (input.universe_mode !== 'rolling') {
    if (input.membership || input.trading_dates || input.trading_status) throw new ProviderError('invalid_input', '成分历史、交易状态和交易日历须指定 universe_mode=rolling');
    return;
  }
  if (input.codes || input.universe || !input.market || !input.membership?.length || !input.trading_dates?.length) {
    throw new ProviderError('invalid_input', 'rolling 须提供 market、membership 和 trading_dates。不支持用固定名单或今日快照替代历史。');
  }
  const sessions = input.trading_dates.map(day);
  if (sessions.some((date, i) => i > 0 && date <= sessions[i - 1])) throw new ProviderError('invalid_input', '交易日历必须升序且不重复');
  const dates = sessions.filter(date => date <= end);
  if (!dates.some(date => date >= start)) throw new ProviderError('invalid_input', '检验区间内没有声明交易日');

  const records = input.membership.map(snapshot);
  const selected: typeof records = [];
  const byDate = timeline(records, dates, false).map(current => {
    if (!current) return -1;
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
  const trading = input.trading_status && tradingHistory(input.trading_status, dates, codes);
  return { codes, membership: { dates, byDate, snapshots, ...(trading && { trading }) } };
}

export function membershipNotes(history: Membership, close: readonly Series[], kept: readonly number[], from: number, groups: ReadonlySet<string>): string[] {
  const byRequest = new Map(kept.map((request, index) => [request, close[index]]));
  let [unknownDays, eligible, noClose, missingGroup, withWeight] = [0, 0, 0, 0, 0];
  const statuses = { active: 0, unlisted: 0, suspended: 0, delisted: 0, unknown: 0 };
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
      if (history.trading) {
        const status = history.trading[index][date];
        statuses[status] += 1;
        if (status !== 'active') return;
      }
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
    `成分覆盖 ${spans.join('、')}；${initialGap ? '此前' : '合计'} ${unknownDays} 个检验交易日名单未知，未参与。成员日 ${eligible}，${history.trading ? '其中交易状态正常但' : ''}缺收盘价 ${noClose}，有收盘价但缺所需行业 ${missingGroup}。非成员不入分母。`,
    history.trading
      ? `成员日交易状态：正常 ${statuses.active}，未上市 ${statuses.unlisted}，停牌 ${statuses.suspended}，退市 ${statuses.delisted}，未知 ${statuses.unknown}。仅正常日可排名和成交，调出后仍按交易状态与报价判断退出。`
      : '未提供 trading_status；仅按报价及可用的限价推断成交，无法识别停牌填充值或确认上市、退市状态。',
    ...(withWeight ? [`${withWeight} 个成员日提供指数权重，分组仍按等权计算。`] : []),
  ];
}
