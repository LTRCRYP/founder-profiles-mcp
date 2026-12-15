import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './fixture/data.js';

export const FIXTURE = globalThis.FIXTURE;
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_DIR = path.join(ROOT, 'test', 'fixture');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

/** Serves the synthetic test page on a free local port. */
export async function startFixtureServer() {
  let pageLoads = 0;
  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const file = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!/^[\w.-]+$/.test(file)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(path.join(FIXTURE_DIR, file));
      if (file === 'index.html') pageLoads++;
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    pageLoads: () => pageLoads,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** What the server should print for one fixture paragraph. */
export function expectedParagraph(segments) {
  let out = '';
  for (const seg of segments) {
    if (typeof seg === 'number') {
      out += `[${seg}]`;
      continue;
    }
    const chunk =
      typeof seg === 'string'
        ? seg
        : seg.mixed.map((m) => (typeof m === 'string' ? m : m.em ? m.em : `[${m.link[0]}](${m.link[1]})`)).join('');
    out += (out ? ' ' : '') + chunk;
  }
  return out;
}

export const founderByName = (name) => FIXTURE.founders.find((f) => f.name === name);
export const toolText = (result) => result.content.map((c) => c.text).join('\n');
