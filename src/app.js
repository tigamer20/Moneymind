// The HTTP layer: security headers, static files, JSON bodies, origin checks, login and the
// session cookie. `createApp` returns a plain (req, res) handler for node:http, so tests can
// run it on a random port with an in-memory database.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from './validate.js';
import { createApi } from './api.js';
import { createAuth, LoginLimiter, clientIp } from './auth.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const MAX_BODY = 1024 * 1024; // 1 MB for every JSON request...
const MAX_IMPORT_BODY = 10 * 1024 * 1024; // ...except restoring a backup, which can be larger.

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function securityHeaders(res, production) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

function sendJson(res, status, body, headers = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (declared > limit) {
      reject(new HttpError(413, 'Request is too large'));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        reject(new HttpError(413, 'Request is too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

async function readJson(req, limit) {
  const raw = await readBody(req, limit);
  if (!raw.trim()) return {};
  const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  // Requiring JSON also stops plain HTML forms on other sites from posting here.
  if (type !== 'application/json') throw new HttpError(415, 'Send the request body as application/json');
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'The request body must be a JSON object');
  }
  return body;
}

// A request that changes data must come from this site. Browsers always send Origin on
// fetch() POST/PUT/DELETE; scripts like curl send none, and cannot carry a victim's cookie.
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (origin === undefined) {
    const site = req.headers['sec-fetch-site'];
    return site === undefined || site === 'same-origin' || site === 'none';
  }
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

async function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return sendText(res, 400, 'Bad request');
  }
  if (decoded.includes('\0')) return sendText(res, 400, 'Bad request');
  if (decoded === '/' || decoded === '') decoded = '/index.html';
  const file = path.resolve(PUBLIC_DIR, `.${path.posix.normalize(decoded)}`);
  // Never serve anything outside public/, whatever ../ or encoded tricks the path contains.
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) return sendText(res, 404, 'Not found');
  if (path.basename(file).startsWith('.')) return sendText(res, 404, 'Not found');

  let stat;
  try {
    stat = await fs.promises.stat(file);
  } catch {
    return sendText(res, 404, 'Not found');
  }
  if (!stat.isFile()) return sendText(res, 404, 'Not found');

  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    ETag: etag,
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

export function createApp({ db, password, sessionSecret, production = false, trustProxy = false, now, limiter } = {}) {
  const auth = createAuth({ password, secret: sessionSecret, secure: production, now: now ? () => now().getTime() : undefined });
  const api = createApi(db, { now });
  const logins = limiter || new LoginLimiter();

  async function handleApi(req, res, url) {
    const { pathname } = url;
    const method = req.method;
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);

    if (mutating && !sameOrigin(req)) throw new HttpError(403, 'Request blocked: it did not come from this site');

    // Public endpoints.
    if (pathname === '/api/health' && method === 'GET') {
      try {
        const reply = await api({ method, path: pathname, query: url.searchParams });
        return sendJson(res, 200, reply.body);
      } catch (err) {
        console.error('Health check failed:', err.message);
        return sendJson(res, 503, { ok: false, error: 'database unavailable' });
      }
    }
    if (pathname === '/api/session' && method === 'GET') {
      return sendJson(res, 200, { authenticated: auth.isAuthenticated(req), authRequired: auth.enabled });
    }
    if (pathname === '/api/login' && method === 'POST') {
      const body = await readJson(req, MAX_BODY);
      if (!auth.enabled) return sendJson(res, 200, { authenticated: true, authRequired: false });
      const ip = clientIp(req, trustProxy);
      const wait = logins.retryAfter(ip);
      if (wait) {
        return sendJson(res, 429, { error: `Too many wrong passwords. Try again in ${Math.ceil(wait / 60)} minute(s).` },
          { 'Retry-After': String(wait) });
      }
      if (!auth.checkPassword(body.password)) {
        logins.fail(ip);
        return sendJson(res, 401, { error: 'Wrong password' });
      }
      logins.succeed(ip);
      return sendJson(res, 200, { authenticated: true, authRequired: true }, { 'Set-Cookie': auth.issue() });
    }
    if (pathname === '/api/logout' && method === 'POST') {
      return sendJson(res, 200, { authenticated: false, authRequired: auth.enabled }, { 'Set-Cookie': auth.clear() });
    }

    if (!auth.isAuthenticated(req)) throw new HttpError(401, 'Please log in');

    const body = mutating ? await readJson(req, pathname === '/api/import' ? MAX_IMPORT_BODY : MAX_BODY) : undefined;
    const reply = await api({ method, path: pathname, query: url.searchParams, body });
    return sendJson(res, reply.status, reply.body, reply.headers);
  }

  return async function handler(req, res) {
    securityHeaders(res, production);
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return sendText(res, 400, 'Bad request');
    }
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method not allowed');
      return await serveStatic(req, res, url.pathname);
    } catch (err) {
      if (res.headersSent) return res.destroy();
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      console.error(err);
      return sendJson(res, 500, { error: 'Something went wrong on the server. Check the logs.' });
    }
  };
}
