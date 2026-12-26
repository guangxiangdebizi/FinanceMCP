import { recordResult } from '../../../toolResult.js';
/** One runner for the statements of Hong Kong and US companies; the two tools differ only in their interfaces. */
import { failed, invalidInput } from '../../../utils/failure.js';
import { normalizeOptionalDate } from '../../../utils/inputValidation.js';
import { callTushare, incompleteNotice, type TushareRow } from '../client.js';

export type StatementArgs = {
  ts_code: string;
  data_type: string;
  start_date?: string;
  end_date?: string;
  period?: string;
  ind_name?: string;
};

type TextResult = { content: Array<{ type: string; text: string }> };

export interface StatementSource {
  readonly title: string;
  readonly api: string;
  readonly format: (rows: readonly TushareRow[], code: string) => TextResult;
}

export function statementTool(market: string, sources: Readonly<Record<string, StatementSource>>) {
  return {
    async run(args: StatementArgs): Promise<TextResult> {
      try {
        console.log(`${market}公司综合表现查询参数:`, args);
        const source = Object.hasOwn(sources, args.data_type) ? sources[args.data_type] : undefined;
        if (!source) throw invalidInput(`data_type 应为 ${Object.keys(sources).join('、')} 之一`);

        const period = normalizeOptionalDate(args.period, 'period');
        const dates = period ? { period } : {
          start_date: normalizeOptionalDate(args.start_date, 'start_date'),
          end_date: normalizeOptionalDate(args.end_date, 'end_date'),
        };
        const result = await callTushare(source.api, { ts_code: args.ts_code, ...dates, ...(args.ind_name && { ind_name: args.ind_name }) });
        if (!result.data.length) {
          return recordResult(`# ${args.ts_code} ${market}${source.title}数据\n\n没有符合条件的记录，请检查股票代码和报告期。`, false);
        }
        const answer = source.format(result.data, args.ts_code);
        return { content: [{ type: 'text', text: incompleteNotice(result, 'end_date') + answer.content[0].text }] };
      } catch (error) {
        console.error(`${market}公司业绩查询错误:`, error);
        return failed(error, {
          content: [{ type: 'text', text: `${market}公司业绩查询失败: ${error instanceof Error ? error.message : String(error)}` }],
        });
      }
    },
  };
}
