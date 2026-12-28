import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isIsoDay } from '../financial/time.js';
import { validateAgainstSchema } from '../utils/jsonSchemaLite.js';

interface Policy {
  directory: string;
  scope: string;
  source: string;
  access_through: string;
  retention: 'records' | 'reference_only';
  allow_export: boolean;
}

const string = { type: 'string' };
const policySchema = {
  type: 'object',
  properties: {
    directory: string, scope: string, source: string, access_through: string,
    retention: { type: 'string', enum: ['records', 'reference_only'] },
    allow_export: { type: 'boolean' },
  },
  required: ['directory', 'scope', 'source', 'access_through', 'retention', 'allow_export'],
};
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const day = () => new Date().toISOString().slice(0, 10);

// The CLI scope is only an assertion. Grants and independent encryption keys
// come from the operator's environment, never from an imported batch.
export async function openStore(scope: string) {
  const file = process.env.FINANCE_ARCHIVE_POLICY;
  const secret = process.env.FINANCE_ARCHIVE_KEY;
  if (!file || !secret || !/^[0-9a-f]{64}$/i.test(secret)) throw new Error('Archive grant or key unavailable');
  const policy: Policy = JSON.parse(await readFile(file, 'utf8'));
  if (validateAgainstSchema(policy, policySchema).length || !isAbsolute(policy.directory)
      || !isIsoDay(policy.access_through)) throw new Error('Invalid archive grant');
  if (policy.scope !== scope) throw new Error('Archive scope mismatch');
  const observed = day();
  if (observed > policy.access_through) throw new Error('Archive unavailable: access_expired');
  const key = Buffer.from(secret, 'hex');
  const { directory, source, retention } = policy;
  const context = (index: number, previous: string | null) => Buffer.from(JSON.stringify([
    'statement-journal/v1', scope, source, retention, index, previous,
  ]));
  let head: string | null = null;
  let count = 0;

  function checkClock() {
    if (day() !== observed) throw new Error('Observation day changed; retry with a fresh grant');
  }

  async function read(consume: (batch: unknown) => void, pin?: string) {
    const files = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new Error('Archive unavailable: archive_gap');
      throw error;
    });
    const names = files.filter(s => s.endsWith('.batch'))
      .sort((a, b) => parseInt(a) - parseInt(b));
    for (const name of names) {
      const index = ++count;
      if (name !== index + '.batch') throw new Error('Archive unavailable: archive_gap');
      const bytes = await readFile(join(directory, name));
      let batch: unknown;
      try {
        const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 });
        cipher.setAAD(context(index, head));
        cipher.setAuthTag(bytes.subarray(12, 28));
        const plain = Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]);
        batch = JSON.parse(plain.toString('utf8'));
      } catch {
        throw new Error('Archive scope, key or integrity mismatch');
      }
      consume(batch);
      head = digest(bytes);
      if (pin !== undefined && head === pin) break;
    }
    checkClock();
    if (pin !== undefined && head !== pin) throw new Error('Pinned archive unavailable: archive_gap');
    if (!head) throw new Error('Archive unavailable: archive_gap');
    return head;
  }

  async function append(batch: unknown, initialize: boolean) {
    checkClock();
    if (initialize) await mkdir(directory, { mode: 0o700 });
    const index = count + 1;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(context(index, head));
    const body = Buffer.concat([cipher.update(JSON.stringify(batch), 'utf8'), cipher.final()]);
    const bytes = Buffer.concat([iv, cipher.getAuthTag(), body]);
    // Racing writers target the same sequence number. Only one can commit.
    // A torn last file fails authentication rather than exposing a stale head.
    const handle = await open(join(directory, index + '.batch'), 'wx', 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    return digest(bytes);
  }
  return { policy, observed, read, append };
}
