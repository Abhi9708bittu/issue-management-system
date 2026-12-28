import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.js';
import { IssueStore } from './issue-store.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const MAX_BODY_BYTES = 1_000_000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const err = new Error('Request body too large.');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('Request body must be a JSON object.');
      err.status = 400;
      throw err;
    }
    return parsed;
  } catch (err) {
    if (err.status) throw err;
    const bad = new Error('Request body is not valid JSON.');
    bad.status = 400;
    throw bad;
  }
}

async function serveStatic(res, pathname) {
  const requested = pathname === '/' ? '/index.html' : pathname;
  // Keep the resolved path inside PUBLIC_DIR: block ../ traversal.
  const safe = normalize(requested).replace(/^(\.\.(\/|\\|$))+/, '');
  const filePath = join(PUBLIC_DIR, safe);
  if (!filePath.startsWith(PUBLIC_DIR.endsWith(sep) ? PUBLIC_DIR : PUBLIC_DIR + sep)) {
    sendJson(res, 403, { error: { code: 'FORBIDDEN', message: 'Path is outside the public directory.' } });
    return;
  }
  try {
    const file = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream',
      'Content-Length': file.length,
      'Cache-Control': 'no-store',
    });
    res.end(file);
  } catch {
    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `${pathname} was not found.` } });
  }
}

export function createApp({ store = new IssueStore(), seed = true } = {}) {
  if (seed) store.seedSampleIssues();
  const api = createApi(store);

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);

    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: `${req.method} is not supported here.` } });
        return;
      }
      await serveStatic(res, url.pathname);
      return;
    }

    let body = {};
    if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') {
      try {
        body = await readBody(req);
      } catch (err) {
        sendJson(res, err.status ?? 400, { error: { code: 'BAD_REQUEST', message: err.message } });
        return;
      }
    } else {
      req.resume();
    }

    try {
      const { status, body: payload } = api({
        method: req.method,
        pathname: url.pathname,
        query: url.searchParams,
        body,
      });
      sendJson(res, status, payload);
    } catch (err) {
      console.error('Unhandled error:', err);
      sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong.' } });
    }
  });

  return { server, store, api };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const { server } = createApp({ seed: process.env.SEED !== 'false' });
  server.listen(port, () => {
    console.log(`Issue Management System running at http://localhost:${port}`);
    console.log('In-memory storage: all data resets when this process stops.');
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
