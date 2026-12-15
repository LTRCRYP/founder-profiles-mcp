import { chromium } from 'playwright';
import { biographySignature, markEntryButton, readBiography, readIndex } from './extract.js';

const TARGET = '[data-fp-mcp-target]';
const TOGGLE = '[data-fp-mcp-toggle]';
const HOUR = 60 * 60 * 1000;

/** An error whose message is safe and useful to show to the model as-is. */
export class SiteError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Drives the public Founder Profiles reader in a headless browser: it loads
 * the page once, then reads the list, uses the page's own search box and
 * opens biographies by clicking them, exactly as a visitor would. It never
 * signs in and never calls the site's back end directly.
 */
export class SiteReader {
  #queue = Promise.resolve();
  #browser = null;
  #page = null;
  #idleTimer = null;
  #lastOpenAt = 0;
  #index = null;

  /**
   * @param {{
   *   url: string, cache: import('./cache.js').DiskCache,
   *   indexTtlMs?: number, biographyTtlMs?: number, minIntervalMs?: number,
   *   timeoutMs?: number, idleMs?: number, headless?: boolean
   * }} opts
   */
  constructor(opts) {
    this.url = opts.url;
    this.cache = opts.cache;
    this.indexTtlMs = opts.indexTtlMs ?? 24 * HOUR;
    this.biographyTtlMs = opts.biographyTtlMs ?? 7 * 24 * HOUR;
    this.minIntervalMs = opts.minIntervalMs ?? 1500;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.idleMs = opts.idleMs ?? 5 * 60 * 1000;
    this.headless = opts.headless ?? true;
  }

  // ---------------------------------------------------------------- public

  /**
   * The full founder list, grouped by founding decade.
   * @param {{ refresh?: boolean, allowStale?: boolean }} [opts]
   *   allowStale: accept a saved list of any age instead of reloading the site.
   */
  async getIndex(opts = {}) {
    const key = `index:${this.url}`;
    if (!opts.refresh) {
      const maxAge = opts.allowStale ? Infinity : this.indexTtlMs;
      if (this.#index && Date.now() - this.#index.fetchedAt < maxAge) return this.#index;
      const hit = await this.cache.get(key, maxAge);
      if (hit) {
        this.#index = { ...hit.value, fetchedAt: hit.savedAt };
        return this.#index;
      }
    }
    return this.#exclusive(async () => {
      const page = await this.#ensurePage();
      const read = await this.#applyFilter(page, '');
      if (read.groups.length === 0) {
        throw new SiteError('The founder list on the site is empty right now; try again in a moment.');
      }
      const value = { total: read.total, groups: read.groups };
      await this.cache.set(key, value);
      this.#index = { ...value, fetchedAt: Date.now() };
      return this.#index;
    });
  }

  /**
   * Runs a query through the site's own search box and returns what it shows.
   * @param {string} query
   */
  async search(query) {
    return this.#exclusive(async () => {
      const page = await this.#ensurePage();
      await this.#dismissDialog(page);
      await this.#applyFilter(page, '');
      const read = await this.#applyFilter(page, query);
      await this.#applyFilter(page, '').catch(() => {});
      return { groups: read.groups };
    });
  }

  /** The name under which one founder's biography is saved. */
  biographyKey(entry) {
    return `bio:${this.url}:${entry.name}|${entry.company || ''}`;
  }

  /**
   * Opens one biography and returns its text and sources.
   * @param {{ name: string, company: string|null, decade?: string }} entry an entry from getIndex()
   * @param {{ refresh?: boolean }} [opts]
   */
  async getBiography(entry, opts = {}) {
    const key = this.biographyKey(entry);
    const cached = async () => {
      if (opts.refresh) return null;
      const hit = await this.cache.get(key, this.biographyTtlMs);
      return hit ? { ...hit.value, fetchedAt: hit.savedAt, fromCache: true } : null;
    };
    const early = await cached();
    if (early) return early;

    return this.#exclusive(async () => {
      const queued = await cached();
      if (queued) return queued;

      const wait = this.#lastOpenAt + this.minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);

      const page = await this.#ensurePage();
      await this.#dismissDialog(page);
      const before = await page.evaluate(biographySignature);
      if (before.heading !== entry.name || before.paragraphs === 0) {
        await this.#openEntry(page, entry);
        this.#lastOpenAt = Date.now();
        await this.#waitForBiography(page, entry, before);
      }
      const read = await page.evaluate(readBiography);
      await this.#applyFilter(page, '').catch(() => {});

      if (!read || read.paragraphs.length === 0) {
        throw new SiteError(
          `The page for ${entry.name} opened but no biography text was found. The site layout may have changed.`,
        );
      }
      const value = { ...read, listName: entry.name, decade: entry.decade ?? null };
      if (!value.company && entry.company) value.company = entry.company;
      await this.cache.set(key, value);
      return { ...value, fetchedAt: Date.now(), fromCache: false };
    });
  }

  async close() {
    clearTimeout(this.#idleTimer);
    await this.#queue.catch(() => {});
    await this.#closeBrowser();
  }

  // --------------------------------------------------------------- private

  /** Serialises page work: one browser page, one operation at a time. */
  #exclusive(fn) {
    const run = this.#queue.then(
      () => fn(),
      () => fn(),
    );
    this.#queue = run.then(
      () => this.#armIdleTimer(),
      async (err) => {
        // After an unexpected failure start from a fresh page next time.
        if (!(err instanceof SiteError)) await this.#closeBrowser();
        this.#armIdleTimer();
      },
    );
    return run.catch((err) => {
      if (err instanceof SiteError) throw err;
      throw new SiteError(`Reading the site failed: ${String(err.message || err).split('\n')[0]}`);
    });
  }

  #armIdleTimer() {
    clearTimeout(this.#idleTimer);
    if (!this.#browser) return;
    this.#idleTimer = setTimeout(() => {
      this.#queue = this.#queue.then(() => this.#closeBrowser());
    }, this.idleMs);
    this.#idleTimer.unref();
  }

  async #closeBrowser() {
    const browser = this.#browser;
    this.#browser = null;
    this.#page = null;
    if (browser) await browser.close().catch(() => {});
  }

  async #ensurePage() {
    if (this.#page && !this.#page.isClosed()) return this.#page;
    await this.#closeBrowser();

    try {
      this.#browser = await chromium.launch({ headless: this.headless });
    } catch (err) {
      throw new SiteError(
        `Could not start the headless browser (${String(err.message).split('\n')[0]}). ` +
          'Run "npx playwright install chromium" in the server folder and try again.',
      );
    }
    const context = await this.#browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
    const page = await context.newPage();
    page.setDefaultTimeout(this.timeoutMs);

    try {
      await page.goto(this.url, { waitUntil: 'domcontentloaded', timeout: this.timeoutMs });
      await page.waitForFunction(`(${readIndex.toString()})().groups.length > 0`, null, {
        timeout: this.timeoutMs,
      });
    } catch (err) {
      const where = page.url();
      await this.#closeBrowser();
      let path = '';
      try {
        path = new URL(where).pathname;
      } catch {}
      if (/^\/(landing|login|signin|sign-in)\b/.test(path)) {
        throw new SiteError(
          `${this.url} sent the reader to its sign-in page (${where}). The public library may have moved or closed; ` +
            'this server only reads what is public and will not sign in.',
        );
      }
      throw new SiteError(
        `The founder list did not appear at ${this.url} within ${Math.round(this.timeoutMs / 1000)} s ` +
          `(${String(err.message).split('\n')[0]}). The site may be down, blocking automated browsers, or its layout may have changed.`,
      );
    }

    await this.#dismissDialog(page, 3000);
    this.#page = page;
    return page;
  }

  /** Closes the welcome letter (or any other overlay) so clicks reach the list. */
  async #dismissDialog(page, waitForItMs = 0) {
    const dialog = page.getByRole('dialog').first();
    if (waitForItMs) await dialog.waitFor({ state: 'visible', timeout: waitForItMs }).catch(() => {});
    if (!(await dialog.isVisible().catch(() => false))) return;
    await page.keyboard.press('Escape');
    try {
      await dialog.waitFor({ state: 'hidden', timeout: 2000 });
      return;
    } catch {}
    await dialog.click({ position: { x: 8, y: 8 }, timeout: 2000 }).catch(() => {});
    await dialog.waitFor({ state: 'hidden', timeout: 2000 }).catch(() => {});
  }

  /** Types into the site's search box and returns the list once it has settled. */
  async #applyFilter(page, text) {
    const box = page.getByRole('textbox').first();
    const current = await box.inputValue();
    if (current !== text) {
      const before = JSON.stringify((await page.evaluate(readIndex)).groups);
      await box.fill(text);
      // Wait for the list to react; a query that changes nothing just runs out the clock.
      const reactBy = Date.now() + 2500;
      while (Date.now() < reactBy) {
        const now = JSON.stringify((await page.evaluate(readIndex)).groups);
        if (now !== before) break;
        await page.waitForTimeout(150);
      }
    }
    // Then wait until two reads in a row agree.
    const settleBy = Date.now() + 4000;
    let previous = null;
    for (;;) {
      const read = await page.evaluate(readIndex);
      const signature = JSON.stringify(read.groups);
      if (signature === previous || Date.now() > settleBy) return read;
      previous = signature;
      await page.waitForTimeout(200);
    }
  }

  async #openEntry(page, entry) {
    const wanted = { name: entry.name, company: entry.company };
    await this.#applyFilter(page, entry.name);
    let mark = await page.evaluate(markEntryButton, wanted);
    if (!mark.found) {
      // The search did not surface this name; look in the unfiltered list.
      await this.#applyFilter(page, '');
      mark = await page.evaluate(markEntryButton, wanted);
    }
    if (!mark.found) {
      this.#index = null;
      throw new SiteError(
        `"${entry.name}" is not in the site's list any more. Call list_founders with refresh=true to reload the list.`,
      );
    }
    const target = page.locator(TARGET).first();
    const clickable = async (ms) => {
      try {
        await target.click({ trial: true, timeout: ms });
        return true;
      } catch {
        return false;
      }
    };
    let ready = mark.visible && (await clickable(1500));
    if (!ready) {
      await this.#dismissDialog(page);
      if (mark.hasToggle) {
        // The row is folded away under "N more": unfold its decade first.
        await page.locator(TOGGLE).first().click({ timeout: 2000 }).catch(() => {});
      }
      ready = await clickable(2500);
    }
    if (ready) {
      try {
        await target.click({ timeout: 4000 });
        return;
      } catch {}
    }
    // Last resort: trigger the row's own click handler without the pointer.
    await target.evaluate((el) => el.click());
  }

  async #waitForBiography(page, entry, before) {
    const startedAt = Date.now();
    const deadline = startedAt + this.timeoutMs;
    let lastSignature = null;
    let stableSince = 0;
    for (;;) {
      const sig = await page.evaluate(biographySignature);
      const headingSwitched = sig.heading === entry.name || (sig.heading !== '' && sig.heading !== before.heading);
      // The heading can change before the text does; do not read the old text under the new name.
      const textSwitched = sig.length !== before.length || Date.now() - startedAt > 3000;
      if (headingSwitched && textSwitched && sig.paragraphs > 0) {
        const signature = JSON.stringify(sig);
        if (signature !== lastSignature) {
          lastSignature = signature;
          stableSince = Date.now();
        } else if (Date.now() - stableSince >= 400) {
          return;
        }
      } else {
        lastSignature = null;
      }
      if (Date.now() > deadline) {
        throw new SiteError(
          `Timed out after ${Math.round(this.timeoutMs / 1000)} s waiting for the biography of ${entry.name} to load.`,
        );
      }
      await page.waitForTimeout(200);
    }
  }
}
