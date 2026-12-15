import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Small JSON-on-disk cache so repeat questions do not reload the site. */
export class DiskCache {
  /** @param {{ dir?: string, enabled?: boolean }} [opts] */
  constructor(opts = {}) {
    this.dir = opts.dir || path.join(os.homedir(), '.cache', 'founder-profiles-mcp');
    this.enabled = opts.enabled !== false;
  }

  file(key) {
    const slug = key
      .normalize('NFKD')
      .replace(/[^\w]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .toLowerCase();
    const hash = createHash('sha1').update(key).digest('hex').slice(0, 10);
    return path.join(this.dir, `${slug || 'entry'}-${hash}.json`);
  }

  /** When the entry was last written (ms), or null if it is not saved. */
  async mtime(key) {
    if (!this.enabled) return null;
    try {
      return (await stat(this.file(key))).mtimeMs;
    } catch {
      return null;
    }
  }

  /**
   * @param {string} key
   * @param {number} ttlMs entries older than this are ignored (Infinity: any age)
   * @returns {Promise<any|null>}
   */
  async get(key, ttlMs) {
    if (!this.enabled) return null;
    try {
      const raw = JSON.parse(await readFile(this.file(key), 'utf8'));
      if (raw.key !== key || typeof raw.savedAt !== 'number') return null;
      if (Date.now() - raw.savedAt > ttlMs) return null;
      return { value: raw.value, savedAt: raw.savedAt };
    } catch {
      return null;
    }
  }

  /** @param {string} key @param {any} value */
  async set(key, value) {
    if (!this.enabled) return;
    try {
      await mkdir(this.dir, { recursive: true });
      const file = this.file(key);
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify({ key, savedAt: Date.now(), value }));
      await rename(tmp, file);
    } catch (err) {
      console.error('[founder-profiles-mcp] cache write failed:', err.message);
    }
  }
}
