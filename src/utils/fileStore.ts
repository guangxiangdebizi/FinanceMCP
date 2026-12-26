/**
 * Files for data that is expensive to fetch or compute again. Everything in here can be deleted at any
 * time. A directory that cannot be used switches the store off instead of failing the request.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';

export interface FileStoreOptions {
  readonly directory: string;
  readonly maxBytes: number;
  readonly now?: () => number;
}

const HOUR = 3_600_000;
const EXTENSION = '.json.gz';
const [compress, decompress] = [promisify(gzip), promisify(gunzip)];

export class FileStore {
  private lastSweep = 0;
  private broken = false;
  private readonly now: () => number;

  constructor(private readonly options: FileStoreOptions) {
    this.now = options.now ?? Date.now;
  }

  /** Keys can hold credentials' fingerprints and codes, so only their hash becomes a file name. */
  private path(key: string): string {
    const name = createHash('sha256').update(key).digest('hex');
    return join(this.options.directory, name.slice(0, 2), name.slice(2) + EXTENSION);
  }

  private markUsed(path: string): Promise<void> {
    const now = new Date(this.now());
    return utimes(path, now, now);
  }

  async read<T>(key: string): Promise<{ readonly value: T; readonly savedAt: number } | undefined> {
    const path = this.path(key);
    try {
      const entry = JSON.parse((await decompress(await readFile(path))).toString('utf8'));
      if (entry.key !== key) return undefined;
      // Many file systems do not record when a file was read, so the time of last use is set here.
      if (this.now() - (await stat(path)).atimeMs > HOUR) await this.markUsed(path);
      return entry;
    } catch (error) {
      // A missing file is the normal case; an unreadable one is as good as missing and gets replaced.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('缓存文件读取失败，重新获取:', (error as Error).message);
      return undefined;
    }
  }

  async write(key: string, value: unknown): Promise<void> {
    if (this.broken) return;
    const path = this.path(key);
    // Written aside and renamed, so another process never sees half a file.
    const draft = `${path}.${randomUUID()}.tmp`;
    try {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(draft, await compress(JSON.stringify({ key, savedAt: this.now(), value })));
      await rename(draft, path);
      await this.markUsed(path);
    } catch (error) {
      await rm(draft, { force: true }).catch(() => undefined);
      const { code } = error as NodeJS.ErrnoException;
      // Windows refuses to replace a file another process has open; that process stores the same data.
      if (code === 'EPERM' || code === 'EBUSY') return;
      this.broken = true;
      console.warn(`缓存目录 ${this.options.directory} 不可写，本次运行不使用本地缓存:`, (error as Error).message);
      return;
    }
    await this.sweep();
  }

  /** Removes the files that were not used for the longest time until the rest fits. */
  private async sweep(): Promise<void> {
    if (this.now() - this.lastSweep < HOUR) return;
    this.lastSweep = this.now();
    const { directory, maxBytes } = this.options;
    const names = await readdir(directory, { recursive: true }).catch(() => []);
    // A configured directory may also contain unrelated compressed data.
    const owned = names.filter(name => /^[a-f0-9]{2}[\\/][a-f0-9]{62}\.json\.gz$/.test(name));
    const files = (await Promise.all(owned.map(async name => {
      const path = join(directory, name);
      const info = await stat(path).catch(() => undefined);
      return info ? [{ path, size: info.size, used: info.atimeMs }] : [];
    }))).flat().sort((a, b) => b.used - a.used);
    let kept = 0;
    for (const { path, size } of files) {
      kept += size;
      if (kept > maxBytes) await rm(path, { force: true }).catch(() => undefined);
    }
  }
}

export const DEFAULT_DIRECTORY = join(homedir(), '.finance-mcp', 'data');
