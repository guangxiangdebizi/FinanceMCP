import * as dotenv from 'dotenv';

// 本地开发从 .env 加载；部署平台直接注入环境变量。
dotenv.config();

/** The only place server-level source settings are read. Blank values count as unset. */
export function readEnv(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}
