// Authentication, rate limiting, origin checks, security headers and static file safety.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { createAuth, LoginLimiter } from '../src/auth.js';

test('without APP_PASSWORD (local mode) the API is open', async () => {
  const app = await startApp();
  try {
    assert.deepEqual((await app.get('/api/session')).data, { authenticated: true, authRequired: false });
    assert.equal((await app.get('/api/accounts')).status, 200);
  } finally {
    await app.close();
  }
});

test('with APP_PASSWORD: login, session cookie, logout', async () => {
  const app = await startApp({ password: 'correct horse', sessionSecret: 'test-secret', production: true });
  try {
    assert.equal((await app.get('/api/accounts')).status, 401);
    assert.equal((await app.get('/api/health')).status, 200);
    assert.deepEqual((await app.get('/api/session')).data, { authenticated: false, authRequired: true });

    const wrong = await app.post('/api/login', { password: 'nope' });
    assert.equal(wrong.status, 401);
    assert.equal(app.getCookie(), '');

    const ok = await app.post('/api/login', { password: 'correct horse' });
    assert.equal(ok.status, 200);
    const setCookie = ok.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /Max-Age=2592000/);
    assert.equal((await app.get('/api/accounts')).status, 200);

    // A tampered cookie is rejected.
    const [name, value] = app.getCookie().split('=');
    const [expires, sig] = value.split('.');
    app.setCookie(`${name}=${Number(expires) + 1000}.${sig}`);
    assert.equal((await app.get('/api/accounts')).status, 401);
    app.setCookie(`${name}=${value}`);

    const out = await app.post('/api/logout');
    assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
    assert.equal((await app.get('/api/accounts')).status, 401);
  } finally {
    await app.close();
  }
});

test('sessions expire, and a different secret or password invalidates them', () => {
  let now = 1_000_000;
  const auth = createAuth({ password: 'pw', secret: 's1', secure: false, now: () => now });
  const cookie = auth.issue().split(';')[0];
  const req = { headers: { cookie } };
  assert.equal(auth.isAuthenticated(req), true);
  assert.equal(createAuth({ password: 'pw', secret: 's2', now: () => now }).isAuthenticated(req), false);
  assert.equal(createAuth({ password: 'other', secret: 's1', now: () => now }).isAuthenticated(req), false);
  now += 31 * 24 * 3600 * 1000;
  assert.equal(auth.isAuthenticated(req), false);
});

test('failed logins are rate-limited per IP', async () => {
  const limiter = new LoginLimiter({ perIp: 3, global: 100 });
  const app = await startApp({ password: 'pw', sessionSecret: 'x', trustProxy: true, limiter });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await app.post('/api/login', { password: 'bad' }, { 'X-Forwarded-For': '1.2.3.4' })).status, 401);
    const blocked = await app.post('/api/login', { password: 'pw' }, { 'X-Forwarded-For': '1.2.3.4' });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    // Another IP can still log in.
    assert.equal((await app.post('/api/login', { password: 'pw' }, { 'X-Forwarded-For': '5.6.7.8' })).status, 200);
  } finally {
    await app.close();
  }
});

test('the global limit caps failures from many IPs', () => {
  let now = 0;
  const limiter = new LoginLimiter({ perIp: 5, global: 4, windowMs: 1000, now: () => now });
  for (let i = 0; i < 4; i++) limiter.fail(`10.0.0.${i}`);
  assert.ok(limiter.retryAfter('10.9.9.9') > 0);
  now = 1001;
  assert.equal(limiter.retryAfter('10.9.9.9'), 0);
});

test('mutating requests from another origin are refused', async () => {
  const app = await startApp();
  try {
    const host = new URL(app.base).host;
    assert.equal((await app.post('/api/accounts', { name: 'x', kind: 'cash' }, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await app.post('/api/accounts', { name: 'x', kind: 'cash' }, { Origin: `http://${host}` })).status, 201);
    assert.equal((await app.post('/api/accounts', { name: 'x', kind: 'cash' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    // Form posts (not JSON) are refused.
    const form = await fetch(`${app.base}/api/accounts`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=x&kind=cash' });
    assert.equal(form.status, 415);
  } finally {
    await app.close();
  }
});

test('bodies over 1 MB are refused', async () => {
  const app = await startApp();
  try {
    const res = await fetch(`${app.base}/api/accounts`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x'.repeat(1_100_000), kind: 'cash' }),
    });
    assert.equal(res.status, 413);
  } finally {
    await app.close();
  }
});

test('security headers and static files', async () => {
  const app = await startApp();
  try {
    const page = await fetch(`${app.base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.doesNotMatch(page.headers.get('content-security-policy'), /unsafe-inline/);
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await fetch(`${app.base}/app.js`)).status, 200);
    assert.equal((await fetch(`${app.base}/nope.js`)).status, 404);
    for (const path of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/%2e%2e%2fsrc/db.js', '/js/../../server.js', '/%00']) {
      const res = await fetch(`${app.base}${path}`);
      assert.ok([400, 404].includes(res.status), `${path} -> ${res.status}`);
      assert.doesNotMatch(await res.text(), /dependencies|openDatabase|createServer/);
    }
    assert.equal((await app.get('/api/nope')).status, 404);
    assert.equal((await app.request('PATCH', '/api/accounts')).status, 405);
  } finally {
    await app.close();
  }
});
