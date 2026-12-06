// Single-password authentication with a stateless, HMAC-signed session cookie.
//
// The cookie holds an expiry time and a signature over it, made with SESSION_SECRET. The
// signature also covers a fingerprint of APP_PASSWORD, so changing the password logs every
// device out. Nothing is stored on the server, so sessions survive restarts and redeploys.

import crypto from 'node:crypto';

export const COOKIE_NAME = 'mm_session';
export const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

const hmac = (key, value) => crypto.createHmac('sha256', key).update(value).digest();

// Compares two strings in constant time by comparing their HMACs, which have equal length.
function safeEqual(a, b, key) {
  return crypto.timingSafeEqual(hmac(key, String(a)), hmac(key, String(b)));
}

export function parseCookies(header) {
  const cookies = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

export function createAuth({ password, secret, secure, now = () => Date.now() }) {
  const enabled = Boolean(password);
  const key = secret || crypto.randomBytes(32).toString('hex');
  const fingerprint = hmac(key, `password:${password || ''}`).toString('base64url');
  const sign = (expires) => hmac(key, `session:v1:${expires}:${fingerprint}`).toString('base64url');

  const cookie = (value, maxAgeSeconds) => [
    `${COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');

  return {
    enabled,

    checkPassword(candidate) {
      if (!enabled || typeof candidate !== 'string') return false;
      return safeEqual(candidate, password, key);
    },

    // A Set-Cookie header value for a new 30-day session.
    issue() {
      const expires = now() + SESSION_MS;
      return cookie(`${expires}.${sign(expires)}`, SESSION_MS / 1000);
    },

    clear() {
      return cookie('', 0);
    },

    isAuthenticated(req) {
      if (!enabled) return true;
      const value = parseCookies(req.headers.cookie)[COOKIE_NAME];
      if (!value) return false;
      const [expiresText, signature] = value.split('.');
      const expires = Number(expiresText);
      if (!Number.isSafeInteger(expires) || expires <= now() || !signature) return false;
      return safeEqual(signature, sign(expires), key);
    },
  };
}

// Counts failed logins in a sliding window. Each IP gets a small allowance; a global allowance
// also caps the total, because behind a proxy an attacker could fake a new IP on every try.
export class LoginLimiter {
  constructor({ perIp = 10, global = 100, windowMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
    this.perIp = perIp;
    this.global = global;
    this.windowMs = windowMs;
    this.now = now;
    this.failures = new Map(); // ip -> array of timestamps
    this.all = [];
  }

  #prune(list) {
    const cutoff = this.now() - this.windowMs;
    while (list.length && list[0] <= cutoff) list.shift();
    return list;
  }

  // Seconds until this IP may try again, or 0 if it may try now.
  retryAfter(ip) {
    const list = this.#prune(this.failures.get(ip) || []);
    if (!list.length) this.failures.delete(ip);
    this.#prune(this.all);
    const waits = [];
    if (list.length >= this.perIp) waits.push(list[0] + this.windowMs - this.now());
    if (this.all.length >= this.global) waits.push(this.all[0] + this.windowMs - this.now());
    return waits.length ? Math.max(1, Math.ceil(Math.max(...waits) / 1000)) : 0;
  }

  fail(ip) {
    const t = this.now();
    if (!this.failures.has(ip)) this.failures.set(ip, []);
    this.failures.get(ip).push(t);
    this.all.push(t);
    // Keep memory bounded if many IPs fail once and never return.
    if (this.failures.size > 10_000) {
      for (const [k, v] of this.failures) if (!this.#prune(v).length) this.failures.delete(k);
    }
  }

  succeed(ip) {
    this.failures.delete(ip);
  }
}

// The caller's IP. On Render the TCP peer is Render's proxy, and the real client is the first
// address in X-Forwarded-For, so that header is only trusted when told to.
export function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}
