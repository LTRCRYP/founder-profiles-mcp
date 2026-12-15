import { buildCorpus, buildDocument } from './analysis.js';
import { flattenIndex } from './match.js';
import { SiteError } from './site.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The saved biographies, prepared for search and comparison. Nothing here
 * touches the site: it works on whatever get_biography or a sync has already
 * written to disk, however old.
 */
export class Library {
  #memo = new Map();
  #signature = null;
  #corpus = null;

  /** @param {import('./site.js').SiteReader} reader */
  constructor(reader) {
    this.reader = reader;
  }

  /**
   * @returns {Promise<{ corpus: object, saved: number, total: number, missing: object[] }>}
   */
  async load() {
    if (!this.reader.cache.enabled) {
      throw new SiteError(
        'Saving to disk is switched off (FOUNDER_PROFILES_CACHE=off), so there is no saved library to search or compare.',
      );
    }
    const entries = flattenIndex(await this.reader.getIndex({ allowStale: true }));
    const docs = [];
    const missing = [];
    for (const entry of entries) {
      const key = this.reader.biographyKey(entry);
      const mtime = await this.reader.cache.mtime(key);
      if (mtime === null) {
        this.#memo.delete(key);
        missing.push(entry);
        continue;
      }
      let memo = this.#memo.get(key);
      if (!memo || memo.mtime !== mtime) {
        const hit = await this.reader.cache.get(key, Infinity);
        if (!hit || !Array.isArray(hit.value.paragraphs)) {
          missing.push(entry);
          continue;
        }
        memo = { mtime, doc: buildDocument(entry, hit.value) };
        this.#memo.set(key, memo);
      }
      docs.push(memo.doc);
    }
    const signature = docs.map((d) => `${d.name}|${d.company}`).join('\n') + [...this.#memo.values()].map((m) => m.mtime).join(',');
    if (signature !== this.#signature) {
      this.#corpus = buildCorpus(docs);
      this.#signature = signature;
    }
    return { corpus: this.#corpus, saved: docs.length, total: entries.length, missing };
  }
}

/**
 * Saves every biography that is not on disk yet: one at a time, with a pause
 * between page loads, and resumable (already-saved biographies are skipped).
 */
export class LibrarySync {
  #state = { running: false, startedAt: null, finishedAt: null, planned: 0, done: 0, failed: [], current: null, note: null };
  #stop = false;

  /**
   * @param {import('./site.js').SiteReader} reader
   * @param {{ intervalMs?: number, onProgress?: (state: object, entry: object, error?: Error) => void }} [opts]
   */
  constructor(reader, opts = {}) {
    this.reader = reader;
    this.intervalMs = opts.intervalMs ?? 3000;
    this.onProgress = opts.onProgress || (() => {});
  }

  get state() {
    return { ...this.#state, failed: [...this.#state.failed] };
  }

  /** Counts what is saved against the founder list. */
  async coverage() {
    const entries = flattenIndex(await this.reader.getIndex({ allowStale: true }));
    const missing = [];
    for (const entry of entries) {
      if ((await this.reader.cache.mtime(this.reader.biographyKey(entry))) === null) missing.push(entry);
    }
    return { total: entries.length, saved: entries.length - missing.length, missing };
  }

  /** Rough time left, from the pause and a few seconds per page. */
  estimateMinutes(count) {
    return Math.max(1, Math.round((count * (this.intervalMs + 3500)) / 60000));
  }

  /**
   * Starts a pass in the background and returns at once.
   * @returns {Promise<{ started: boolean, missing: number }>}
   */
  async start() {
    if (this.#state.running) return { started: false, missing: this.#state.planned - this.#state.done };
    if (!this.reader.cache.enabled) {
      throw new SiteError('Saving to disk is switched off (FOUNDER_PROFILES_CACHE=off), so a sync has nowhere to write.');
    }
    await this.reader.getIndex({ refresh: true });
    const { missing } = await this.coverage();
    this.#stop = false;
    this.#state = {
      running: missing.length > 0,
      startedAt: Date.now(),
      finishedAt: missing.length ? null : Date.now(),
      planned: missing.length,
      done: 0,
      failed: [],
      current: null,
      note: missing.length ? null : 'Nothing to do: every biography is already saved.',
    };
    if (missing.length) this.finished = this.#run(missing);
    return { started: missing.length > 0, missing: missing.length };
  }

  stop() {
    if (this.#state.running) this.#stop = true;
  }

  async #run(missing) {
    let failuresInARow = 0;
    for (const entry of missing) {
      if (this.#stop) {
        this.#state.note = 'Stopped on request.';
        break;
      }
      this.#state.current = entry.name;
      try {
        await this.reader.getBiography(entry);
        failuresInARow = 0;
        this.#state.done++;
        this.onProgress(this.state, entry);
      } catch (err) {
        failuresInARow++;
        this.#state.done++;
        this.#state.failed.push({ name: entry.name, reason: err.message });
        this.onProgress(this.state, entry, err);
        if (failuresInARow >= 5) {
          this.#state.note = `Stopped after five failures in a row. Last error: ${err.message}`;
          break;
        }
      }
      if (this.intervalMs) await sleep(this.intervalMs);
    }
    this.#state.running = false;
    this.#state.current = null;
    this.#state.finishedAt = Date.now();
  }
}
