// Database layer: PostgreSQL in production (DATABASE_URL), SQLite file for local use.
//
// Every query is written once with PostgreSQL-style placeholders ($1, $2, ...). For SQLite they
// are rewritten to ?1, ?2, ... which SQLite binds the same way. Money is always stored as
// integer cents to avoid floating point rounding errors.

import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = (dialect) => {
  const id = dialect === 'pg' ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const money = dialect === 'pg' ? 'BIGINT' : 'INTEGER';
  const real = dialect === 'pg' ? 'DOUBLE PRECISION' : 'REAL';
  return [
    `CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS accounts (
      id ${id},
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('checking', 'savings', 'credit', 'cash')),
      opening_balance ${money} NOT NULL DEFAULT 0,
      credit_limit ${money},
      apr ${real},
      due_day INTEGER,
      interest_rate ${real},
      goal_amount ${money},
      goal_date TEXT,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS transactions (
      id ${id},
      date TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
      amount ${money} NOT NULL CHECK (amount > 0),
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      to_account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
      category TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS transactions_date ON transactions (date)`,
    `CREATE INDEX IF NOT EXISTS transactions_account ON transactions (account_id)`,
    `CREATE INDEX IF NOT EXISTS transactions_to_account ON transactions (to_account_id)`,
    `CREATE TABLE IF NOT EXISTS budgets (
      category TEXT PRIMARY KEY,
      monthly_limit ${money} NOT NULL CHECK (monthly_limit >= 0)
    )`,
    `CREATE TABLE IF NOT EXISTS wishlist (
      id ${id},
      name TEXT NOT NULL,
      price ${money} NOT NULL CHECK (price > 0),
      url TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      unlock_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'bought', 'skipped')),
      decided_at TEXT,
      transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL
    )`,
  ];
};

// PostgreSQL returns BIGINT and SUM() as strings: turn numeric strings back into numbers for
// the money columns we know about. Values stay well below Number.MAX_SAFE_INTEGER cents.
const NUMERIC_COLUMNS = new Set([
  'id', 'opening_balance', 'credit_limit', 'goal_amount', 'amount', 'account_id', 'to_account_id',
  'monthly_limit', 'price', 'transaction_id', 'balance', 'total', 'spent', 'count', 'due_day',
  'archived',
]);

function normaliseRow(row) {
  for (const key of Object.keys(row)) {
    if (NUMERIC_COLUMNS.has(key) && typeof row[key] === 'string') row[key] = Number(row[key]);
  }
  return row;
}

async function openPostgres(url) {
  const { default: pg } = await import('pg');
  // Neon connection strings end in ?sslmode=require&channel_binding=require. pg would warn that
  // sslmode=require changes meaning in a future version, so take those two options out of the
  // string and set them explicitly: verified TLS (Neon uses public certificates) and channel
  // binding when asked for. Settings left in the string would override the explicit ones.
  const parsed = new URL(url);
  const sslmode = parsed.searchParams.get('sslmode');
  const channelBinding = parsed.searchParams.get('channel_binding');
  parsed.searchParams.delete('sslmode');
  parsed.searchParams.delete('channel_binding');
  let ssl;
  if (sslmode === 'disable') ssl = false;
  else if (sslmode === 'no-verify') ssl = { rejectUnauthorized: false };
  else if (sslmode) ssl = { rejectUnauthorized: true };
  const pool = new pg.Pool({
    connectionString: parsed.toString(),
    ...(ssl === undefined ? {} : { ssl }),
    enableChannelBinding: channelBinding === 'require',
    max: 5,
    // Serverless Postgres (Neon) closes idle connections: recycle them before that happens.
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 15_000,
  });
  pool.on('error', (err) => console.error('Postgres pool error:', err.message));

  const run = async (client, sql, params = []) => {
    const result = await client.query(sql, params);
    return result.rows.map(normaliseRow);
  };

  return {
    dialect: 'pg',
    query: (sql, params) => run(pool, sql, params),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const value = await fn({ query: (sql, params) => run(client, sql, params) });
        await client.query('COMMIT');
        return value;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function openSqlite(file) {
  const { DatabaseSync } = await import('node:sqlite');
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL');

  const run = (sql, params = []) => {
    const statement = db.prepare(sql.replace(/\$(\d+)/g, '?$1'));
    const values = params.map((v) => (typeof v === 'boolean' ? Number(v) : v));
    return statement.all(...values).map((row) => normaliseRow({ ...row }));
  };

  // DatabaseSync is synchronous, but a transaction callback awaits between statements, so
  // another request could slip in. A promise chain makes transactions run one at a time.
  let queue = Promise.resolve();

  return {
    dialect: 'sqlite',
    query: async (sql, params) => {
      await queue;
      return run(sql, params);
    },
    transaction(fn) {
      const next = queue.then(async () => {
        db.exec('BEGIN');
        try {
          const value = await fn({ query: async (sql, params) => run(sql, params) });
          db.exec('COMMIT');
          return value;
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });
      queue = next.catch(() => {});
      return next;
    },
    close: async () => db.close(),
  };
}

export async function openDatabase(url) {
  const isPostgres = /^postgres(ql)?:\/\//i.test(url || '');
  const db = isPostgres
    ? await openPostgres(url)
    : await openSqlite(url ? url.replace(/^sqlite:(\/\/)?/i, '') : './data/moneymind.db');
  for (const statement of SCHEMA(db.dialect)) await db.query(statement);
  return db;
}
