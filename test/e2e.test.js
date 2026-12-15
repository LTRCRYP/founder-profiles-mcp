// End-to-end tests: a real MCP client talks to the real server, which drives a
// real headless browser against the synthetic test page in test/fixture.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expectedParagraph, FIXTURE, founderByName, ROOT, startFixtureServer, toolText } from './helpers.js';

const SERVER = path.join(ROOT, 'src', 'server.js');
let fixture;
let cacheDir;

const serverEnv = (extra = {}) => ({
  ...process.env,
  FOUNDER_PROFILES_URL: fixture.url,
  FOUNDER_PROFILES_CACHE_DIR: cacheDir,
  FOUNDER_PROFILES_MIN_INTERVAL_MS: '0',
  FOUNDER_PROFILES_TIMEOUT_MS: '15000',
  ...extra,
});

before(async () => {
  fixture = await startFixtureServer();
  cacheDir = await mkdtemp(path.join(os.tmpdir(), 'fp-mcp-test-'));
});
after(async () => {
  await fixture.close();
  await rm(cacheDir, { recursive: true, force: true });
});

describe('over stdio', () => {
  let client;
  const call = (name, args = {}) => client.callTool({ name, arguments: args });

  before(async () => {
    client = new Client({ name: 'e2e', version: '0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], env: serverEnv(), stderr: 'pipe' }));
  });
  after(async () => {
    await client.close();
  });

  test('advertises its tools with input schemas; only the sync is not read-only', async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      'compare_founders',
      'explore_themes',
      'find_common_ground',
      'get_biography',
      'get_sources',
      'list_founders',
      'search_biographies',
      'search_founders',
      'sync_library',
    ]);
    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, 'object');
      assert.equal(tool.annotations.readOnlyHint, tool.name !== 'sync_library');
      assert.ok(tool.description.length > 40);
    }
    const bio = tools.find((t) => t.name === 'get_biography');
    assert.deepEqual(bio.inputSchema.required, ['name']);
  });

  test('list_founders returns every founder, including folded rows, by decade', async () => {
    const out = toolText(await call('list_founders'));
    assert.match(out, /^11 founders, 1870s to 2020s /);
    for (const f of FIXTURE.founders) assert.ok(out.includes(`- ${f.name} — ${f.company}`), `missing ${f.name}`);
    assert.ok(out.indexOf('## 2020s') < out.indexOf('## 1990s'));
    assert.ok(out.indexOf('## 1950s') < out.indexOf('## 1870s'));
    assert.ok(!/\d+ more|Select|Show less/.test(out), 'interface buttons leaked into the list');
    assert.ok(!out.includes('Note: the site reports'), 'row count should equal the count the page shows');
  });

  test('list_founders narrows by decade and by company', async () => {
    const nineties = toolText(await call('list_founders', { decade: '1994' }));
    assert.match(nineties, /^2 of 11 founders match/);
    assert.ok(nineties.includes('Sam Rivers') && nineties.includes('Dana Whitlock') && !nineties.includes('Sam Rivera'));

    const company = toolText(await call('list_founders', { company: 'thornbury' }));
    assert.match(company, /^1 of 11 founders match/);
    assert.ok(company.includes('Elias Thornbury — Thornbury-Hale Iron Works'));

    const none = await call('list_founders', { decade: '1700s' });
    assert.equal(none.isError, true);
    assert.match(toolText(none), /Decades available: 2020s, 1990s, 1950s, 1870s/);
  });

  test("search_founders uses the page's own search (topic and region tags)", async () => {
    const out = toolText(await call('search_founders', { query: 'Europe' }));
    const expected = FIXTURE.founders.filter((f) => f.tags.includes('Europe'));
    assert.match(out, new RegExp(`^${expected.length} founders match "Europe"`));
    for (const f of FIXTURE.founders) {
      assert.equal(out.includes(`- ${f.name} —`), expected.includes(f), `${f.name} wrongly ${expected.includes(f) ? 'missing' : 'included'}`);
    }
    // The search box is cleared afterwards, so the next listing is complete again.
    assert.match(toolText(await call('list_founders', { refresh: true })), /^11 founders/);
  });

  test('search_founders reports an empty result and offers near names', async () => {
    assert.match(toolText(await call('search_founders', { query: 'zeppelins' })), /shows nothing for "zeppelins"\. Try a broader term/);
    const near = toolText(await call('search_founders', { query: 'Jonas Wiedel' }));
    assert.match(near, /Closest names in the list:\n- Jonas Weidel — Kestrel Works \(2020s\)/);
  });

  test('get_biography returns header facts, exact text with markers, and sources', async () => {
    const f = founderByName('Théo Marchetti');
    const out = toolText(await call('get_biography', { name: 'theo marchetti' }));
    assert.ok(out.startsWith('# Théo Marchetti\n\n'));
    assert.ok(out.includes('**Company:** Atelier Nord · **Founded:** January 9, 2023 · **Decade:** 2020s'));
    assert.ok(out.includes(`**Length:** ${f.words} words · **Reading time:** ${f.minutes} min`));
    for (const segments of f.paragraphs) {
      const want = expectedParagraph(segments);
      assert.ok(out.includes(`\n\n${want}\n\n`), `paragraph not reproduced exactly:\n${want}`);
    }
    f.sources.forEach((s, i) => assert.ok(out.includes(`${i + 1}. ${s.title} — ${s.url}`)));
    assert.ok(out.includes(`_Biography written by Nova Global. Read the original at ${fixture.url} (read on `));

    const extractedWords = f.paragraphs.map(expectedParagraph).join(' ').replace(/\[\d+\]/g, '').replace(/\]\([^)]*\)/g, '').split(/\s+/).filter(Boolean).length;
    assert.equal(extractedWords, f.words, 'fixture sanity: page word count equals text word count');
  });

  test('get_biography can leave the sources out', async () => {
    const out = toolText(await call('get_biography', { name: 'Théo Marchetti', include_sources: false }));
    assert.ok(!out.includes('## Sources'));
    assert.ok(out.includes('[1]'));
  });

  test('each biography carries its own text (no stale text under a new heading)', async () => {
    for (const name of ['Mara Okafor', 'Sam Rivers', 'Elias Thornbury', 'Mara Okafor']) {
      const f = founderByName(name);
      const out = toolText(await call('get_biography', { name, refresh: true }));
      assert.ok(out.startsWith(`# ${name}\n`));
      assert.ok(out.includes(`Marker for tests: ${f.slug}.`), `${name}: wrong body text`);
      assert.equal((out.match(/Marker for tests:/g) || []).length, 1);
      assert.ok(out.includes(`**Company:** ${f.company} · **Founded:** ${f.founded}`));
      assert.ok(out.includes(f.sources[0].url));
    }
  });

  test('the biography already on screen at load is read correctly', async () => {
    const f = founderByName(FIXTURE.defaultFounder);
    const out = toolText(await call('get_biography', { name: f.name }));
    assert.ok(out.includes(`Marker for tests: ${f.slug}.`));
    assert.ok(out.includes('**Company:** Brandt Instruments · **Founded:** 1957 · **Decade:** 1950s'));
  });

  test('folded rows open: one found through search, one the search cannot find', async () => {
    const ingrid = toolText(await call('get_biography', { name: 'ingrid sorensen' }));
    assert.ok(ingrid.startsWith('# Ingrid Sørensen\n') && ingrid.includes('Marker for tests: ingrid-s-rensen.'), ingrid.slice(0, 200));
    const twins = toolText(await call('get_biography', { name: 'Hana and Kenji Mori' }));
    assert.ok(twins.startsWith('# Hana & Kenji Mori\n') && twins.includes(`Marker for tests: ${founderByName('Hana & Kenji Mori').slug}.`));
  });

  test('ambiguous and unknown names come back as tool errors with guidance', async () => {
    const sam = await call('get_biography', { name: 'Sam' });
    assert.equal(sam.isError, true);
    assert.match(toolText(sam), /- Sam Rivera — Quillbase \(2020s\)\n- Sam Rivers — Old Mill Software \(1990s\)/);

    const nobody = await call('get_biography', { name: 'Zebulon Quux' });
    assert.equal(nobody.isError, true);
    assert.match(toolText(nobody), /No founder named "Zebulon Quux"/);

    const company = toolText(await call('get_biography', { name: 'Parallax' }));
    assert.ok(company.startsWith('# Dana Whitlock\n'), 'a unique company name should resolve to its founder');
  });

  test('get_sources lists numbered titles and links only', async () => {
    const f = founderByName('Dana Whitlock');
    const out = toolText(await call('get_sources', { name: 'Dana Whitlock' }));
    assert.equal(out, `Sources cited in the biography of Dana Whitlock (3):\n\n${f.sources.map((s, i) => `${i + 1}. ${s.title} — ${s.url}`).join('\n')}`);
  });

  test('biographies are saved to disk and reused; the page is loaded once', async () => {
    const files = await readdir(cacheDir);
    assert.ok(files.some((f) => f.startsWith('index-')), 'index not saved');
    assert.ok(files.some((f) => f.includes('dana-whitlock')), 'biography not saved');
    const started = Date.now();
    await call('get_biography', { name: 'Dana Whitlock' });
    assert.ok(Date.now() - started < 300, 'a saved biography should not need the browser');
    assert.equal(fixture.pageLoads(), 1, 'the page should have been loaded exactly once in this session');
  });

  test('rejects arguments that do not fit the schema', async () => {
    const bad = await call('get_biography', {}).catch((err) => ({ isError: true, content: [{ type: 'text', text: err.message }] }));
    assert.equal(bad.isError, true);
    assert.match(toolText(bad), /name/);
  });
});

describe('when the page nests its list differently (flat layout)', () => {
  let client;
  let flatCache;
  const call = (name, args = {}) => client.callTool({ name, arguments: args });

  before(async () => {
    flatCache = await mkdtemp(path.join(os.tmpdir(), 'fp-mcp-flat-'));
    client = new Client({ name: 'e2e-flat', version: '0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER],
        env: serverEnv({ FOUNDER_PROFILES_URL: `${fixture.url}?layout=flat`, FOUNDER_PROFILES_CACHE_DIR: flatCache }),
        stderr: 'pipe',
      }),
    );
  });
  after(async () => {
    await client.close();
    await rm(flatCache, { recursive: true, force: true });
  });

  test('still reads every founder under the right decade', async () => {
    const out = toolText(await call('list_founders'));
    assert.match(out, /^11 founders, 1870s to 2020s /);
    const section = (decade) => out.split('## ').find((part) => part.startsWith(decade));
    for (const f of FIXTURE.founders) assert.ok(section(f.decade).includes(`- ${f.name} — ${f.company}`), `${f.name} not under ${f.decade}`);
  });

  test('still searches and opens visible and folded rows', async () => {
    assert.match(toolText(await call('search_founders', { query: 'AI' })), /^3 founders match "AI"/);
    for (const name of ['Priya Nandakumar', 'Ingrid Sørensen', 'Hana & Kenji Mori', 'Elias Thornbury']) {
      const out = toolText(await call('get_biography', { name }));
      assert.ok(out.startsWith(`# ${name}\n`) && out.includes(`Marker for tests: ${founderByName(name).slug}.`), `${name} failed`);
    }
  });
});

describe('comparing people with founders (saved library)', () => {
  let client;
  let libraryCache;
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const PERSON =
    'My family emigrated when I was a child, I washed dishes at night to pay rent, and I dropped out of university to start my company.';

  before(async () => {
    libraryCache = await mkdtemp(path.join(os.tmpdir(), 'fp-mcp-library-'));
    client = new Client({ name: 'e2e-library', version: '0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER],
        env: serverEnv({ FOUNDER_PROFILES_CACHE_DIR: libraryCache, FOUNDER_PROFILES_SYNC_INTERVAL_MS: '0' }),
        stderr: 'pipe',
      }),
    );
  });
  after(async () => {
    await client.close();
    await rm(libraryCache, { recursive: true, force: true });
  });

  test('with nothing saved, comparison tools say so and point at the sync', async () => {
    const out = await call('find_common_ground', { person: PERSON });
    assert.equal(out.isError, true);
    assert.match(toolText(out), /None of the 11 biographies are saved yet.*sync_library.*npm run sync/s);
    assert.match(toolText(await call('sync_library')), /^Saved: 0 of 11 biographies\.\nSync: not running\.\nTo save the remaining 11/);
  });

  test('a partly saved library is used, and the gap is stated', async () => {
    await call('get_biography', { name: 'Mara Okafor' });
    const out = toolText(await call('search_biographies', { query: 'graveyard shift dishes' }));
    assert.match(out, /^Searched the text of 1 of 11 biographies; the other 10 are not saved yet \(see sync_library\)\./);
    assert.ok(out.includes('## Mara Okafor — Lumen Loop (2020s)'));
  });

  test('sync_library saves the rest in the background and reports progress', async () => {
    assert.match(toolText(await call('sync_library', { action: 'start' })), /^Started\. Saving 10 biographies one at a time/);
    let status = '';
    for (let i = 0; i < 120 && !/Saved: 11 of 11/.test(status); i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      status = toolText(await call('sync_library', { action: 'status' }));
    }
    assert.match(status, /^Saved: 11 of 11 biographies\./);
    for (let i = 0; i < 20 && /Sync: running/.test(status); i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      status = toolText(await call('sync_library'));
    }
    assert.match(status, /Sync: last pass finished/);
    assert.ok(!status.includes('Could not read'));
    assert.equal(toolText(await call('sync_library', { action: 'start' })), 'Every biography is already saved. Nothing to do.');
  });

  test('find_common_ground ranks the founder who shares the most, with evidence', async () => {
    const out = toolText(await call('find_common_ground', { person: PERSON }));
    assert.match(out, /^Compared the description with all 11 biographies\./);
    assert.ok(out.includes('Themes recognised in the description: Moved countries or grew up in an immigrant family; Left school or university early; Menial or night jobs when young.'));
    const first = out.split('## 2.')[0];
    assert.ok(first.includes('## 1. Mara Okafor — Lumen Loop (2020s)'));
    assert.ok(first.includes('born 1996 in Ilorin, Nigeria · Lumen Loop founded March 3, 2021 (at about 25)'));
    assert.ok(first.includes('- Moved countries or grew up in an immigrant family (¶2): The family emigrated to Canada when Mara was eight, and money was tight for years.'));
    assert.ok(first.includes('- Left school or university early (¶2): Two years into an engineering degree, Mara dropped out to work on the idea full time.'));
    assert.ok(first.includes('- Menial or night jobs when young (¶2): As a teenager Mara washed dishes on the graveyard shift at a roadside diner.'));
    assert.match(first, /Closest passage \(¶2; shared words: [^)]*\): /);
    const names = [...out.matchAll(/^## \d+\. (.+?) — /gm)].map((m) => m[1]);
    assert.deepEqual(names, ['Mara Okafor', 'Théo Marchetti', 'Elias Thornbury'], 'only founders with real overlap, best first');
    assert.ok(!out.includes('[1]'), 'citation markers should not leak into passages');
    assert.ok(out.endsWith(`_Passages are from biographies written by Nova Global. Read the originals at ${fixture.url}_`), 'credit line missing');
  });

  test('find_common_ground honours exclude and decade, and admits when it has little to go on', async () => {
    const without = toolText(await call('find_common_ground', { person: PERSON, exclude: ['Mara Okafor'] }));
    assert.ok(without.includes('## 1. Théo Marchetti') && !without.includes('Mara Okafor —'));
    const old = toolText(await call('find_common_ground', { person: PERSON, decade: '1870s' }));
    assert.deepEqual([...old.matchAll(/^## \d+\. (.+?) — /gm)].map((m) => m[1]), ['Elias Thornbury']);
    const vague = toolText(await call('find_common_ground', { person: 'Enjoys hiking and photography, cooks for friends on weekends and follows football closely.' }));
    assert.ok(vague.includes('No known life theme was recognised in the description'));
  });

  test('search_biographies finds an experience across the library; quotes require the phrase', async () => {
    const forces = toolText(await call('search_biographies', { query: 'served army navy' }));
    assert.match(forces, /^Searched the text of all 11 biographies\. 2 founders match/);
    assert.ok(forces.includes('- ¶2: He served four years in the army as a signals technician.'));
    assert.ok(forces.includes('- ¶2: Walter served in the navy as a radio operator during the war.'));
    const phrase = toolText(await call('search_biographies', { query: '"trading desk"' }));
    assert.match(phrase, /1 founder match/);
    assert.ok(phrase.includes('## Sam Rivera — Quillbase (2020s)'));
    assert.match(toolText(await call('search_biographies', { query: 'zeppelin' })), /No passage matches "zeppelin"/);
    for (const quoted of [forces, phrase]) assert.match(quoted, /Passages are from biographies written by Nova Global\. Read the originals at http[^\n]*_$/);
    assert.match(toolText(await call('search_biographies', { query: 'served army navy', decade: '1950s' })), /1 founder match/);
  });

  test('compare_founders shows what is shared and what is not', async () => {
    const out = toolText(await call('compare_founders', { names: ['sam rivers', 'Walter Brandt'] }));
    assert.ok(out.includes('- **Sam Rivers — Old Mill Software (1990s)**: born 1962 in Leeds, England · Old Mill Software founded October 1, 1994 (at about 32)'));
    assert.ok(out.includes('- **Walter Brandt — Brandt Instruments (1950s)**: born 1921 in Dayton, Ohio · Brandt Instruments founded 1957 (at about 36)'));
    const shared = out.split('## Shared by both')[1].split('## Not shared by all')[0];
    assert.ok(shared.includes('**Military service**') && shared.includes('- Sam Rivers (¶2): He served four years') && shared.includes('- Walter Brandt (¶2): Walter served in the navy'));
    const rest = out.split('## Not shared by all')[1];
    assert.ok(rest.includes('- Programming or electronics from childhood: Sam Rivers'));
    assert.ok(rest.includes('- A parent was an engineer, scientist or academic: Walter Brandt'));
    assert.match(out, /Passages are from biographies written by Nova Global\. Read the originals at http[^\n]*_$/);
    const vague = await call('compare_founders', { names: ['Sam', 'Walter Brandt'] });
    assert.equal(vague.isError, true);
    assert.match(toolText(vague), /"Sam" does not identify one founder/);
  });

  test('explore_themes counts themes and lists who shows one', async () => {
    const all = toolText(await call('explore_themes'));
    assert.ok(all.includes('- Left school or university early (`dropout`): 2'));
    assert.ok(all.includes('- Finance or trading background (`finance`): 1'));
    const one = toolText(await call('explore_themes', { theme: 'left school' }));
    assert.ok(one.includes('Left school or university early: 2 of 11 founders.'));
    assert.ok(one.includes('- **Mara Okafor — Lumen Loop (2020s)** ¶2:') && one.includes('- **Théo Marchetti — Atelier Nord (2020s)** ¶2:'));
    assert.match(one, /Passages are from biographies written by Nova Global\. Read the originals at http[^\n]*_$/);
    assert.ok(toolText(await call('explore_themes', { theme: 'dropout', decade: '1990s' })).includes('No saved biography shows'));
    const unknown = await call('explore_themes', { theme: 'astrology' });
    assert.equal(unknown.isError, true);
    assert.match(toolText(unknown), /Known ids: immigration, parent_loss/);
  });
});

describe('sync from the command line', () => {
  test('saves everything once, then has nothing left to do', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'fp-mcp-cli-'));
    const run = () =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [SERVER, 'sync'], {
          env: serverEnv({ FOUNDER_PROFILES_CACHE_DIR: dir, FOUNDER_PROFILES_SYNC_INTERVAL_MS: '0' }),
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        child.stdout.on('data', (chunk) => (out += chunk));
        child.on('exit', (code) => resolve({ code, out }));
      });
    const first = await run();
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, /Saving 11 biographies/);
    assert.equal((first.out.match(/ saved  /g) || []).length, 11);
    assert.match(first.out, /Saved 11 of 11\./);
    const second = await run();
    assert.equal(second.code, 0);
    assert.match(second.out, /Every biography is already saved/);
    await rm(dir, { recursive: true, force: true });
  });
});

describe('over Streamable HTTP', () => {
  let child;
  let base;

  before(async () => {
    child = spawn(process.execPath, [SERVER, '--http', '--port', '0'], {
      env: serverEnv({ FOUNDER_PROFILES_MCP_TOKEN: 'test-token' }),
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    base = await new Promise((resolve, reject) => {
      let log = '';
      child.stderr.on('data', (chunk) => {
        log += chunk;
        const m = /ready at (http:\/\/[\d.]+:\d+)\/mcp/.exec(log);
        if (m) resolve(m[1]);
      });
      child.on('exit', (code) => reject(new Error(`server exited (${code}): ${log}`)));
      setTimeout(() => reject(new Error(`server did not start: ${log}`)), 10_000).unref();
    });
  });
  after(() => {
    child.kill('SIGTERM');
  });

  test('serves tools to an MCP client that presents the token', async () => {
    const client = new Client({ name: 'e2e-http', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: 'Bearer test-token' } } }),
    );
    const { tools } = await client.listTools();
    assert.equal(tools.length, 9);
    const out = toolText(await client.callTool({ name: 'get_sources', arguments: { name: 'Walter Brandt' } }));
    assert.match(out, /^Sources cited in the biography of Walter Brandt \(3\):/);
    await client.close();
  });

  test('accepts the token as a path segment, and refuses requests without it', async () => {
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } };
    const post = (url, headers = {}) =>
      fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(init) });

    assert.equal((await post(`${base}/mcp`)).status, 401);
    assert.equal((await post(`${base}/mcp/wrong`)).status, 401);
    assert.equal((await post(`${base}/mcp`, { authorization: 'Bearer nope' })).status, 401);
    const ok = await post(`${base}/mcp/test-token`);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).result.serverInfo.name, 'founder-profiles');
    assert.equal((await fetch(`${base}/mcp/test-token`)).status, 405);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    assert.equal((await fetch(`${base}/elsewhere`)).status, 404);
  });
});
