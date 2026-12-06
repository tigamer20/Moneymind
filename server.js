// MoneyMind entry point: reads the environment, opens the database and starts the web server.
//
//   DATABASE_URL    postgres://... (Neon) in production; empty means a local SQLite file
//   APP_PASSWORD    the password for logging in (required in production)
//   SESSION_SECRET  a long random string that signs the login cookie
//   NODE_ENV        "production" on Render
//   PORT            set by Render; 3000 locally

import http from 'node:http';
import { openDatabase } from './src/db.js';
import { createApp } from './src/app.js';

const env = process.env;
const production = env.NODE_ENV === 'production';
const password = env.APP_PASSWORD || '';
const port = Number(env.PORT) || 3000;

if (production && !password) {
  console.error('Refusing to start: APP_PASSWORD is not set. Add it in Render > your service > Environment.');
  process.exit(1);
}
if (production && !/^postgres(ql)?:\/\//i.test(env.DATABASE_URL || '')) {
  console.error('Refusing to start: DATABASE_URL is not a postgres:// connection string. On Render the disk is '
    + 'wiped at every restart, so a local database would lose your data. Paste your Neon connection string.');
  process.exit(1);
}
if (!password) {
  console.warn('WARNING: APP_PASSWORD is not set, so login is turned OFF. Fine on your own computer; never do this online.');
}
if (password && !env.SESSION_SECRET) {
  console.warn('WARNING: SESSION_SECRET is not set. A random one is used, so you will be logged out at every restart.');
}

// Without a password, only this computer may connect. With one (and on Render), listen everywhere.
const host = env.HOST || (password ? '0.0.0.0' : '127.0.0.1');

const db = await openDatabase(env.DATABASE_URL);
const app = createApp({
  db,
  password,
  sessionSecret: env.SESSION_SECRET,
  production,
  // On Render the client IP arrives in X-Forwarded-For; only trust that header behind a proxy.
  trustProxy: production || env.RENDER === 'true' || env.TRUST_PROXY === '1',
});

const server = http.createServer(app);
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.listen(port, host, () => {
  const shown = host === '0.0.0.0' ? 'localhost' : host;
  console.log(`MoneyMind is running on http://${shown}:${port} (database: ${db.dialect === 'pg' ? 'PostgreSQL' : 'SQLite'})`);
});

// Render sends SIGTERM before stopping or redeploying: finish open requests, then close the DB.
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received, shutting down...`);
    server.close(async () => {
      await db.close().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
