// Minimal HTTP plumbing: router, JSON with gzip, static files.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|manifest)|image\/svg)/;

export function sendJson(req, res, data, { status = 200, cache = 'no-store' } = {}) {
  const body = Buffer.from(JSON.stringify(data));
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache };
  if (body.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    const gz = zlib.gzipSync(body, { level: 5 });
    res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': gz.length, Vary: 'Accept-Encoding' });
    res.end(gz);
  } else {
    res.writeHead(status, { ...headers, 'Content-Length': body.length });
    res.end(body);
  }
}

export function sendError(req, res, status, message) {
  sendJson(req, res, { error: message }, { status });
}

const fileCache = new Map();

export function serveStatic(req, res, rootDir, relPath, { maxAge = 0 } = {}) {
  const safe = path.normalize(decodeURIComponent(relPath)).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(rootDir, safe);
  if (!file.startsWith(rootDir)) return false;
  let st;
  try { st = fs.statSync(file); } catch { return false; }
  if (!st.isFile()) return false;
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); res.end(); return true; }
  const gzipOk = COMPRESSIBLE.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const key = `${file}|${gzipOk}`;
  let hit = fileCache.get(key);
  if (!hit || hit.etag !== etag) {
    let body = fs.readFileSync(file);
    if (gzipOk) body = zlib.gzipSync(body, { level: 6 });
    hit = { etag, body };
    fileCache.set(key, hit);
  }
  res.writeHead(200, {
    'Content-Type': type, 'Content-Length': hit.body.length, ETag: etag,
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-cache',
    ...(gzipOk ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
  });
  res.end(hit.body);
  return true;
}

/** Tiny router: add('GET', '/api/train/:id', handler). */
export class Router {
  constructor() { this.routes = []; }
  add(method, pattern, handler) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/\/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
    this.routes.push({ method, re, keys, handler });
  }
  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(pathname);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { handler: r.handler, params };
    }
    return null;
  }
}

/** Server-Sent Events channel with optional gzip (flushed after every event). */
export class SseHub {
  constructor() { this.clients = new Set(); }
  open(req, res, onOpen) {
    const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no', ...(gzip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
    });
    let out = res;
    if (gzip) { out = zlib.createGzip({ level: 5 }); out.pipe(res); }
    const client = {
      send: (event, data) => {
        out.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
        if (gzip) out.flush(zlib.constants.Z_SYNC_FLUSH);
      },
    };
    this.clients.add(client);
    const ping = setInterval(() => client.send('ping', Date.now()), 25000);
    req.on('close', () => { clearInterval(ping); this.clients.delete(client); if (gzip) out.end(); });
    client.send('ready', { t: Date.now() });
    onOpen?.(client);
  }
  broadcast(event, data) {
    if (!this.clients.size) return;
    const payload = JSON.stringify(data);
    for (const c of this.clients) { try { c.send(event, payload); } catch { /* client gone */ } }
  }
}
