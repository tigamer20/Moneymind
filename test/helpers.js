// Starts the real HTTP app on a random port with a fresh in-memory SQLite database.
// Set TEST_DATABASE_URL=postgres://... to run the same tests against an EMPTY PostgreSQL
// database instead (its tables are dropped first), with: npm run test:pg

import http from 'node:http';
import { openDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';

export async function startApp(options = {}) {
  const pgUrl = process.env.TEST_DATABASE_URL;
  if (pgUrl) {
    const reset = await openDatabase(pgUrl);
    await reset.query('DROP TABLE IF EXISTS wishlist, transactions, budgets, accounts, settings CASCADE');
    await reset.close();
  }
  const db = await openDatabase(pgUrl || ':memory:');
  const server = http.createServer(createApp({ db, ...options }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';

  async function request(method, path, body, headers = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, data };
  }

  return {
    base,
    db,
    request,
    get: (path, headers) => request('GET', path, undefined, headers),
    post: (path, body = {}, headers) => request('POST', path, body, headers),
    put: (path, body, headers) => request('PUT', path, body, headers),
    del: (path, headers) => request('DELETE', path, undefined, headers),
    setCookie: (value) => { cookie = value; },
    getCookie: () => cookie,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    },
  };
}
