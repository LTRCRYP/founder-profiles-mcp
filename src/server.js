#!/usr/bin/env node
import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { DiskCache } from './cache.js';
import { Library, LibrarySync } from './library.js';
import { SiteReader } from './site.js';
import { buildServer, SERVER_NAME, SERVER_VERSION } from './tools.js';

const HOUR = 60 * 60 * 1000;
const log = (...args) => console.error('[founder-profiles-mcp]', ...args);

function numberFromEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    log(`ignoring ${name}=${raw}: expected a non-negative number`);
    return fallback;
  }
  return value;
}

function parseArgs(argv) {
  const args = { http: false, port: numberFromEnv('PORT', 3000), host: process.env.HOST || '127.0.0.1' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--http') args.http = true;
    else if (arg === 'sync') args.sync = true;
    else if (arg === '--port') args.port = Number(argv[++i]);
    else if (arg === '--host') args.host = argv[++i];
    else if (arg === '--help' || arg === '-h') args.help = true;
    else {
      log(`unknown argument: ${arg}`);
      args.help = true;
      args.bad = true;
    }
  }
  return args;
}

const HELP = `founder-profiles-mcp ${SERVER_VERSION}

Usage:
  founder-profiles-mcp                 Serve MCP over stdio (for desktop and CLI clients)
  founder-profiles-mcp sync            Save every biography not on disk yet, then exit (resumable)
  founder-profiles-mcp --http          Serve MCP over Streamable HTTP at /mcp
      --port <n>                       Port for --http (default $PORT or 3000)
      --host <addr>                    Address for --http (default 127.0.0.1; use 0.0.0.0 in a container)

Environment:
  FOUNDER_PROFILES_URL                 Site to read (default https://www.founderprofiles.ai/)
  FOUNDER_PROFILES_CACHE_DIR           Where saved copies live (default ~/.cache/founder-profiles-mcp)
  FOUNDER_PROFILES_CACHE=off           Do not save anything to disk
  FOUNDER_PROFILES_INDEX_TTL_HOURS     How long the founder list is reused (default 24)
  FOUNDER_PROFILES_BIO_TTL_HOURS       How long a biography is reused (default 168)
  FOUNDER_PROFILES_MIN_INTERVAL_MS     Minimum gap between biography loads (default 1500)
  FOUNDER_PROFILES_SYNC_INTERVAL_MS    Extra pause between biographies during a sync (default 3000)
  FOUNDER_PROFILES_TIMEOUT_MS          Page timeout (default 30000)
  FOUNDER_PROFILES_HEADFUL=1           Show the browser window (debugging)
  FOUNDER_PROFILES_MCP_TOKEN           With --http: require this token, as "Authorization: Bearer <token>"
                                       or as the path /mcp/<token>
`;

function makeReader() {
  const url = process.env.FOUNDER_PROFILES_URL || 'https://www.founderprofiles.ai/';
  const cache = new DiskCache({
    dir: process.env.FOUNDER_PROFILES_CACHE_DIR || undefined,
    enabled: !/^(off|0|false|no)$/i.test(process.env.FOUNDER_PROFILES_CACHE || ''),
  });
  const reader = new SiteReader({
    url,
    cache,
    indexTtlMs: numberFromEnv('FOUNDER_PROFILES_INDEX_TTL_HOURS', 24) * HOUR,
    biographyTtlMs: numberFromEnv('FOUNDER_PROFILES_BIO_TTL_HOURS', 168) * HOUR,
    minIntervalMs: numberFromEnv('FOUNDER_PROFILES_MIN_INTERVAL_MS', 1500),
    timeoutMs: numberFromEnv('FOUNDER_PROFILES_TIMEOUT_MS', 30_000),
    headless: !process.env.FOUNDER_PROFILES_HEADFUL,
  });
  const library = new Library(reader);
  const sync = new LibrarySync(reader, { intervalMs: numberFromEnv('FOUNDER_PROFILES_SYNC_INTERVAL_MS', 3000) });
  return { reader, url, library, sync };
}

function onShutdown(cleanup) {
  let closing = false;
  const stop = async (code) => {
    if (closing) return;
    closing = true;
    await cleanup().catch(() => {});
    process.exit(code);
  };
  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));
  return stop;
}

async function serveStdio() {
  const { reader, url, library, sync } = makeReader();
  const server = buildServer(reader, { siteUrl: url, library, sync });
  const transport = new StdioServerTransport();
  const stop = onShutdown(() => reader.close());
  transport.onclose = () => stop(0);
  process.stdin.on('end', () => stop(0));
  await server.connect(transport);
  log(`${SERVER_NAME} ${SERVER_VERSION} ready on stdio, reading ${url}`);
}

/** Foreground sync for the command line: prints one line per biography. */
async function runSync() {
  const { reader, url, sync } = makeReader();
  const stop = onShutdown(() => reader.close());
  sync.onProgress = (state, entry, error) => {
    console.log(`${String(state.done).padStart(4)}/${state.planned}  ${error ? 'FAILED ' : 'saved  '} ${entry.name}${error ? `: ${error.message}` : ''}`);
  };
  console.log(`Reading the founder list from ${url}`);
  const { started, missing } = await sync.start();
  if (!started) {
    console.log('Every biography is already saved. Nothing to do.');
    return stop(0);
  }
  console.log(`Saving ${missing} biographies, about ${sync.estimateMinutes(missing)} minutes. Ctrl+C stops it; run again to resume.`);
  await sync.finished;
  const { saved, total } = await sync.coverage();
  const state = sync.state;
  console.log(`\nSaved ${saved} of ${total}.${state.failed.length ? ` ${state.failed.length} failed.` : ''}${state.note ? ` ${state.note}` : ''}`);
  await stop(state.failed.length || saved < total ? 1 : 0);
}

function sameToken(given, expected) {
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req, limitBytes = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) throw Object.assign(new Error('Request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Request body is not valid JSON'), { status: 400 });
  }
}

async function serveHttp({ port, host }) {
  const { reader, url, library, sync } = makeReader();
  const token = process.env.FOUNDER_PROFILES_MCP_TOKEN || '';

  const httpServer = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url || '/', 'http://localhost');
    if (pathname === '/healthz') return sendJson(res, 200, { ok: true, name: SERVER_NAME, version: SERVER_VERSION });

    const inPath = pathname.startsWith('/mcp/') ? decodeURIComponent(pathname.slice(5)) : null;
    if (pathname !== '/mcp' && inPath === null) return sendJson(res, 404, { error: 'Not found' });
    if (token) {
      const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
      const ok = (bearer && sameToken(bearer[1], token)) || (inPath !== null && sameToken(inPath, token));
      if (!ok) return sendJson(res, 401, { error: 'Unauthorized' });
    } else if (inPath !== null) {
      return sendJson(res, 404, { error: 'Not found' });
    }

    if (req.method !== 'POST') {
      // Stateless server: there is no long-lived stream or session to open or delete.
      res.writeHead(405, { allow: 'POST', 'content-type': 'application/json' });
      return res.end(
        JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null }),
      );
    }

    // One short-lived MCP server per request; the browser and cache are shared.
    const server = buildServer(reader, { siteUrl: url, library, sync });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      const body = await readJsonBody(req);
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      log('request failed:', err.message);
      if (!res.headersSent) {
        sendJson(res, err.status || 500, {
          jsonrpc: '2.0',
          error: { code: -32603, message: err.status ? err.message : 'Internal server error' },
          id: null,
        });
      }
    }
  });

  onShutdown(async () => {
    httpServer.close();
    await reader.close();
  });
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, resolve);
  });
  const where = `http://${host}:${httpServer.address().port}/mcp`;
  log(`${SERVER_NAME} ${SERVER_VERSION} ready at ${where}${token ? ' (token required)' : ''}, reading ${url}`);
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  process.stderr.write(HELP);
  process.exit(args.bad ? 1 : 0);
}
(args.sync ? runSync() : args.http ? serveHttp(args) : serveStdio()).catch((err) => {
  log('failed to start:', err.message);
  process.exit(1);
});
