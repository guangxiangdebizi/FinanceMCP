export interface ViewBudget {
  /** Columns of a table, or fields of a single record. */
  readonly columns: number;
  readonly fields: number;
  /** Columns with one value throughout, shown once above the table. */
  readonly common: number;
  readonly rows: number;
  /** Characters per cell; single records have the room for more. */
  readonly cell: number;
  readonly fieldText: number;
  /** Characters of table body, across all tables of a result. */
  readonly characters: number;
  /** Show large amounts in 万 or 亿, rounded to two decimals. */
  readonly scaleNumbers: boolean;
  /** A table with text longer than this becomes a list, because narrow columns of prose are unreadable. */
  readonly listFrom: number;
}

export const VIEWS = {
  auto: { columns: 8, fields: 24, common: 6, rows: 50, cell: 120, fieldText: 300, characters: 16_000, scaleNumbers: false, listFrom: Infinity },
  compact: { columns: 4, fields: 10, common: 3, rows: 20, cell: 40, fieldText: 80, characters: 4_000, scaleNumbers: true, listFrom: 24 },
  full: { columns: Infinity, fields: Infinity, common: Infinity, rows: Infinity, cell: Infinity, fieldText: Infinity, characters: 200_000, scaleNumbers: false, listFrom: Infinity },
} as const satisfies Record<string, ViewBudget>;

export type View = keyof typeof VIEWS;

/** Same shape as a credential spec, so config, headers and CORS can read it the same way. */
export const VIEW_SETTING = { env: 'FINANCE_VIEW', header: 'x-finance-view' } as const;

/** Added to the schema of tools whose first source returns tables. */
export const VIEW_PROPERTY = {
  type: 'string',
  enum: Object.keys(VIEWS) as View[],
  description: '展示方式：auto 按数据形状取舍（默认），compact 适合窄屏，full 不省略行列',
};

/** The first recognized value wins; anything else falls back to `auto`. */
export function parseView(...values: readonly unknown[]): View {
  for (const value of values) {
    const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (Object.hasOwn(VIEWS, name)) return name as View;
  }
  return 'auto';
}
