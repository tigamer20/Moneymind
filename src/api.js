// The JSON API. `createApi(db)` returns a function that takes an already-authenticated request
// (method, path, query, body) and returns a Reply. The HTTP details (cookies, headers, body
// parsing, auth) live in app.js, which keeps this file about the money logic only.

import * as v from './validate.js';
import { HttpError, bad } from './validate.js';
import * as f from './finance.js';

export class Reply {
  constructor(body, { status = 200, headers = {} } = {}) {
    this.body = body;
    this.status = status;
    this.headers = headers;
  }
}

const created = (body) => new Reply(body, { status: 201 });
const notFound = (what) => new HttpError(404, `${what} not found`);
const conflict = (message) => new HttpError(409, message);

export const ACCOUNT_KINDS = ['checking', 'savings', 'credit', 'cash'];
export const TRANSACTION_KINDS = ['income', 'expense', 'transfer'];

export const DEFAULT_SETTINGS = Object.freeze({
  hourly_wage: 0, // cents per hour, after tax ideally
  hours_per_week: 40,
  monthly_income: 0, // cents; 0 means "estimate from wage and hours"
  buy_timer_hours: 48,
  currency: 'CAD',
});

const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));

function bool(value, field) {
  if (value === undefined || value === null || value === '') return false;
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  throw bad(`${field} must be true or false`);
}

const SETTING_PARSERS = {
  hourly_wage: (x) => v.cents(x, 'hourly_wage'),
  hours_per_week: (x) => v.number(x, 'hours_per_week', { min: 0, max: 168, required: true }),
  monthly_income: (x) => v.cents(x, 'monthly_income'),
  buy_timer_hours: (x) => v.number(x, 'buy_timer_hours', { min: 0, max: 8760, required: true }),
  currency: (x) => {
    const code = v.text(x, 'currency', { required: true, max: 3 }).toUpperCase();
    if (!/^[A-Z]{3}$/.test(code) || !CURRENCIES.has(code)) throw bad('currency must be a code like CAD or USD');
    return code;
  },
};

export function parseAccount(b) {
  const kind = v.oneOf(b.kind, 'kind', ACCOUNT_KINDS);
  const credit = kind === 'credit';
  const savings = kind === 'savings';
  return {
    name: v.text(b.name, 'name', { required: true, max: 80 }),
    kind,
    opening_balance: v.cents(b.opening_balance ?? 0, 'opening_balance', { allowNegative: true }),
    credit_limit: credit ? v.cents(b.credit_limit, 'credit_limit', { required: false }) || null : null,
    apr: credit ? v.number(b.apr, 'apr', { min: 0, max: 100 }) : null,
    due_day: credit ? v.number(b.due_day, 'due_day', { min: 1, max: 31, integer: true }) : null,
    interest_rate: savings ? v.number(b.interest_rate, 'interest_rate', { min: 0, max: 100 }) : null,
    goal_amount: savings ? v.cents(b.goal_amount, 'goal_amount', { required: false }) || null : null,
    goal_date: savings ? v.date(b.goal_date, 'goal_date', { required: false }) : null,
    archived: bool(b.archived, 'archived') ? 1 : 0,
  };
}

// Checks the shape of a transaction. Whether its accounts exist is checked by the caller.
export function parseTransaction(b) {
  const kind = v.oneOf(b.kind, 'kind', TRANSACTION_KINDS);
  if (b.account_id === undefined || b.account_id === null || b.account_id === '') throw bad('account is required');
  const t = {
    date: v.date(b.date, 'date'),
    kind,
    amount: v.cents(b.amount, 'amount', { min: 1 }),
    account_id: v.id(b.account_id, 'account_id'),
    to_account_id: null,
    category: kind === 'transfer' ? '' : v.text(b.category, 'category', { max: 50 }),
    note: v.text(b.note, 'note', { max: 500 }),
  };
  if (kind === 'transfer') {
    if (b.to_account_id === undefined || b.to_account_id === null || b.to_account_id === '') {
      throw bad('a transfer needs a destination account');
    }
    t.to_account_id = v.id(b.to_account_id, 'to_account_id');
    if (t.to_account_id === t.account_id) throw bad('a transfer needs two different accounts');
  }
  return t;
}

export function parseWish(b) {
  return {
    name: v.text(b.name, 'name', { required: true, max: 120 }),
    price: v.cents(b.price, 'price', { min: 1 }),
    url: v.url(b.url, 'url'),
    note: v.text(b.note, 'note', { max: 500 }),
  };
}

function isoTimestamp(value, field, { required = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${field} is required`);
    return null;
  }
  const t = typeof value === 'string' ? Date.parse(value) : NaN;
  if (Number.isNaN(t)) throw bad(`${field} must be a date and time`);
  return new Date(t).toISOString();
}

// Balance = opening + income - expenses - transfers out + transfers in.
const ACCOUNTS_SQL = `
  SELECT a.*,
    a.opening_balance
    + COALESCE((SELECT SUM(CASE WHEN t.kind = 'income' THEN t.amount ELSE -t.amount END)
                FROM transactions t WHERE t.account_id = a.id), 0)
    + COALESCE((SELECT SUM(t.amount) FROM transactions t
                WHERE t.kind = 'transfer' AND t.to_account_id = a.id), 0) AS balance
  FROM accounts a`;

const TRANSACTIONS_SQL = `
  SELECT t.*, a.name AS account_name, a.kind AS account_kind,
         b.name AS to_account_name, b.kind AS to_account_kind
  FROM transactions t
  JOIN accounts a ON a.id = t.account_id
  LEFT JOIN accounts b ON b.id = t.to_account_id`;

export function createApi(db, { now = () => new Date() } = {}) {
  const routes = [];
  const route = (method, pattern, handler) => routes.push({ method, pattern: new RegExp(`^${pattern}$`), handler });

  const todayFrom = (query) => (query.get('today') ? v.date(query.get('today'), 'today') : f.todayISO(now()));

  async function getSettings(q = db) {
    const settings = { ...DEFAULT_SETTINGS };
    for (const row of await q.query('SELECT key, value FROM settings')) {
      if (!(row.key in SETTING_PARSERS)) continue;
      try {
        settings[row.key] = JSON.parse(row.value);
      } catch {
        // A damaged value falls back to the default.
      }
    }
    return settings;
  }

  async function saveSettings(q, values) {
    for (const [key, value] of Object.entries(values)) {
      await q.query(
        `INSERT INTO settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        [key, JSON.stringify(value)],
      );
    }
  }

  async function listAccounts(q, today, { includeArchived = true } = {}) {
    const rows = await q.query(`${ACCOUNTS_SQL} ${includeArchived ? '' : 'WHERE a.archived = 0'} ORDER BY a.archived, a.id`);
    return rows.map((a) => f.decorateAccount(a, today));
  }

  async function getAccount(q, id, today) {
    const rows = await q.query(`${ACCOUNTS_SQL} WHERE a.id = $1`, [id]);
    if (!rows.length) throw notFound('Account');
    return f.decorateAccount(rows[0], today);
  }

  async function checkAccountsExist(q, t) {
    const ids = [t.account_id, t.to_account_id].filter(Boolean);
    const rows = await q.query(`SELECT id FROM accounts WHERE id IN (${ids.map((_, i) => `$${i + 1}`).join(', ')})`, ids);
    if (rows.length !== ids.length) throw bad('account does not exist');
  }

  async function getTransaction(q, id) {
    const rows = await q.query(`${TRANSACTIONS_SQL} WHERE t.id = $1`, [id]);
    if (!rows.length) throw notFound('Transaction');
    return rows[0];
  }

  async function getWish(q, id) {
    const rows = await q.query('SELECT * FROM wishlist WHERE id = $1', [id]);
    if (!rows.length) throw notFound('Wishlist item');
    return decorateWish(rows[0]);
  }

  const decorateWish = (w) => ({ ...w, ready: w.status === 'waiting' && Date.parse(w.unlock_at) <= now().getTime() });

  async function savedBySkipping(q) {
    const [row] = await q.query("SELECT COUNT(*) AS count, COALESCE(SUM(price), 0) AS total FROM wishlist WHERE status = 'skipped'");
    return { count: Number(row.count), total: Number(row.total) };
  }

  // ---- Health ------------------------------------------------------------------------------

  route('GET', '/api/health', async () => {
    await db.query('SELECT 1 AS ok');
    return { ok: true, database: db.dialect };
  });

  // ---- Settings ----------------------------------------------------------------------------

  route('GET', '/api/settings', async () => getSettings());

  route('PUT', '/api/settings', async ({ body }) => {
    const values = {};
    for (const [key, value] of Object.entries(body)) {
      if (!(key in SETTING_PARSERS)) throw bad(`unknown setting: ${key}`);
      values[key] = SETTING_PARSERS[key](value);
    }
    await db.transaction((q) => saveSettings(q, values));
    return getSettings();
  });

  // ---- Accounts ----------------------------------------------------------------------------

  route('GET', '/api/accounts', async ({ query }) => {
    const today = todayFrom(query);
    const accounts = await listAccounts(db, today, { includeArchived: query.get('archived') !== '0' });
    return { accounts, totals: f.netWorth(accounts), today };
  });

  route('POST', '/api/accounts', async ({ body, query }) => {
    const a = parseAccount(body);
    const [row] = await db.query(
      `INSERT INTO accounts (name, kind, opening_balance, credit_limit, apr, due_day, interest_rate,
                             goal_amount, goal_date, archived, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [a.name, a.kind, a.opening_balance, a.credit_limit, a.apr, a.due_day, a.interest_rate,
        a.goal_amount, a.goal_date, a.archived, now().toISOString()],
    );
    return created(await getAccount(db, row.id, todayFrom(query)));
  });

  route('GET', '/api/accounts/(\\d+)', async ({ params, query }) => getAccount(db, v.id(params[0]), todayFrom(query)));

  route('PUT', '/api/accounts/(\\d+)', async ({ params, body, query }) => {
    const id = v.id(params[0]);
    const a = parseAccount(body);
    const rows = await db.query(
      `UPDATE accounts SET name = $1, kind = $2, opening_balance = $3, credit_limit = $4, apr = $5,
         due_day = $6, interest_rate = $7, goal_amount = $8, goal_date = $9, archived = $10
       WHERE id = $11 RETURNING id`,
      [a.name, a.kind, a.opening_balance, a.credit_limit, a.apr, a.due_day, a.interest_rate,
        a.goal_amount, a.goal_date, a.archived, id],
    );
    if (!rows.length) throw notFound('Account');
    return getAccount(db, id, todayFrom(query));
  });

  route('DELETE', '/api/accounts/(\\d+)', async ({ params }) => {
    const id = v.id(params[0]);
    // Deleting an account deletes its transactions too (ON DELETE CASCADE).
    const rows = await db.query('DELETE FROM accounts WHERE id = $1 RETURNING id', [id]);
    if (!rows.length) throw notFound('Account');
    return { deleted: id };
  });

  // ---- Transactions ------------------------------------------------------------------------

  route('GET', '/api/transactions', async ({ query }) => {
    const where = [];
    const params = [];
    if (query.get('month')) {
      const { start, end } = f.monthRange(v.month(query.get('month')));
      params.push(start, end);
      where.push(`t.date >= $${params.length - 1} AND t.date < $${params.length}`);
    }
    if (query.get('account')) {
      params.push(v.id(query.get('account'), 'account'));
      where.push(`(t.account_id = $${params.length} OR t.to_account_id = $${params.length})`);
    }
    const limit = query.get('limit') ? v.number(query.get('limit'), 'limit', { min: 1, max: 5000, integer: true }) : 5000;
    params.push(limit);
    return db.query(
      `${TRANSACTIONS_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY t.date DESC, t.id DESC LIMIT $${params.length}`,
      params,
    );
  });

  route('POST', '/api/transactions', async ({ body }) => {
    const t = parseTransaction(body);
    await checkAccountsExist(db, t);
    const [row] = await db.query(
      `INSERT INTO transactions (date, kind, amount, account_id, to_account_id, category, note, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [t.date, t.kind, t.amount, t.account_id, t.to_account_id, t.category, t.note, now().toISOString()],
    );
    return created(await getTransaction(db, row.id));
  });

  route('GET', '/api/transactions/(\\d+)', async ({ params }) => getTransaction(db, v.id(params[0])));

  route('PUT', '/api/transactions/(\\d+)', async ({ params, body }) => {
    const id = v.id(params[0]);
    const t = parseTransaction(body);
    await checkAccountsExist(db, t);
    const rows = await db.query(
      `UPDATE transactions SET date = $1, kind = $2, amount = $3, account_id = $4, to_account_id = $5,
         category = $6, note = $7 WHERE id = $8 RETURNING id`,
      [t.date, t.kind, t.amount, t.account_id, t.to_account_id, t.category, t.note, id],
    );
    if (!rows.length) throw notFound('Transaction');
    return getTransaction(db, id);
  });

  route('DELETE', '/api/transactions/(\\d+)', async ({ params }) => {
    const id = v.id(params[0]);
    const rows = await db.query('DELETE FROM transactions WHERE id = $1 RETURNING id', [id]);
    if (!rows.length) throw notFound('Transaction');
    return { deleted: id };
  });

  // ---- Budgets -----------------------------------------------------------------------------

  route('GET', '/api/budgets', async () => db.query('SELECT category, monthly_limit FROM budgets ORDER BY category'));

  route('PUT', '/api/budgets', async ({ body }) => {
    const category = v.text(body.category, 'category', { required: true, max: 50 });
    const limit = v.cents(body.monthly_limit, 'monthly_limit');
    await db.query(
      `INSERT INTO budgets (category, monthly_limit) VALUES ($1, $2)
       ON CONFLICT (category) DO UPDATE SET monthly_limit = excluded.monthly_limit`,
      [category, limit],
    );
    return { category, monthly_limit: limit };
  });

  route('DELETE', '/api/budgets/([^/]+)', async ({ params }) => {
    let category;
    try {
      category = decodeURIComponent(params[0]);
    } catch {
      throw bad('category is not valid');
    }
    const rows = await db.query('DELETE FROM budgets WHERE category = $1 RETURNING category', [category]);
    if (!rows.length) throw notFound('Budget');
    return { deleted: category };
  });

  // ---- Monthly summary ---------------------------------------------------------------------

  route('GET', '/api/summary', async ({ query }) => {
    const month = query.get('month') ? v.month(query.get('month')) : f.todayISO(now()).slice(0, 7);
    const { start, end } = f.monthRange(month);
    const rows = await db.query(
      `SELECT kind, category, SUM(amount) AS total FROM transactions
       WHERE date >= $1 AND date < $2 AND kind IN ('income', 'expense')
       GROUP BY kind, category`,
      [start, end],
    );
    const budgets = await db.query('SELECT category, monthly_limit FROM budgets');

    let income = 0;
    let expenses = 0;
    const spent = new Map();
    for (const r of rows) {
      const total = Number(r.total);
      if (r.kind === 'income') income += total;
      else {
        expenses += total;
        spent.set(r.category, (spent.get(r.category) || 0) + total);
      }
    }
    const limits = new Map(budgets.map((b) => [b.category, b.monthly_limit]));
    const categories = new Set([...spent.keys(), ...limits.keys()]);
    const byCategory = [...categories].map((category) => {
      const s = spent.get(category) || 0;
      const budget = limits.has(category) ? limits.get(category) : null;
      return {
        category,
        spent: s,
        budget,
        remaining: budget === null ? null : budget - s,
        percent: budget ? Math.round((s / budget) * 1000) / 10 : null,
        over: budget !== null && s > budget,
      };
    }).sort((a, b) => b.spent - a.spent || a.category.localeCompare(b.category));

    const [skippedThisMonth] = await db.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(price), 0) AS total FROM wishlist
       WHERE status = 'skipped' AND decided_at >= $1 AND decided_at < $2`,
      [start, end],
    );

    return {
      month,
      income,
      expenses,
      net: income - expenses,
      budget_total: budgets.reduce((sum, b) => sum + b.monthly_limit, 0),
      budgeted_spent: byCategory.filter((c) => c.budget !== null).reduce((sum, c) => sum + c.spent, 0),
      by_category: byCategory,
      saved_by_skipping: {
        month: { count: Number(skippedThisMonth.count), total: Number(skippedThisMonth.total) },
        all_time: await savedBySkipping(db),
      },
    };
  });

  // ---- Buy timer (wishlist) ----------------------------------------------------------------

  route('GET', '/api/wishlist', async () => {
    const rows = await db.query(
      `SELECT * FROM wishlist ORDER BY CASE status WHEN 'waiting' THEN 0 ELSE 1 END,
         CASE WHEN status = 'waiting' THEN unlock_at ELSE '' END, decided_at DESC, id DESC`,
    );
    return { items: rows.map(decorateWish), saved: await savedBySkipping(db), now: now().toISOString() };
  });

  route('POST', '/api/wishlist', async ({ body }) => {
    const w = parseWish(body);
    const settings = await getSettings();
    const waitHours = body.wait_hours === undefined || body.wait_hours === null || body.wait_hours === ''
      ? settings.buy_timer_hours
      : v.number(body.wait_hours, 'wait_hours', { min: 0, max: 8760 });
    const created_at = now();
    const unlock_at = new Date(created_at.getTime() + waitHours * 3_600_000);
    const [row] = await db.query(
      `INSERT INTO wishlist (name, price, url, note, created_at, unlock_at, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'waiting') RETURNING id`,
      [w.name, w.price, w.url, w.note, created_at.toISOString(), unlock_at.toISOString()],
    );
    return created(await getWish(db, row.id));
  });

  route('GET', '/api/wishlist/(\\d+)', async ({ params }) => getWish(db, v.id(params[0])));

  // Editing never moves the unlock time: shortening the wait would defeat the point.
  route('PUT', '/api/wishlist/(\\d+)', async ({ params, body }) => {
    const id = v.id(params[0]);
    const w = parseWish(body);
    const rows = await db.query(
      'UPDATE wishlist SET name = $1, price = $2, url = $3, note = $4 WHERE id = $5 RETURNING id',
      [w.name, w.price, w.url, w.note, id],
    );
    if (!rows.length) throw notFound('Wishlist item');
    return getWish(db, id);
  });

  route('DELETE', '/api/wishlist/(\\d+)', async ({ params }) => {
    const id = v.id(params[0]);
    const rows = await db.query('DELETE FROM wishlist WHERE id = $1 RETURNING id', [id]);
    if (!rows.length) throw notFound('Wishlist item');
    return { deleted: id };
  });

  // Buying records an expense. Before the timer ends it is refused unless `force` is true.
  route('POST', '/api/wishlist/(\\d+)/buy', async ({ params, body, query }) => {
    const id = v.id(params[0]);
    const force = bool(body.force, 'force');
    const today = body.date ? v.date(body.date, 'date') : todayFrom(query);
    return db.transaction(async (q) => {
      const item = await getWish(q, id);
      if (item.status !== 'waiting') throw conflict(`${item.name} was already ${item.status}`);
      if (!item.ready && !force) {
        throw conflict(`The buy timer for ${item.name} is still running. Wait until it ends, or confirm that you want to buy it early.`);
      }
      const t = parseTransaction({
        kind: 'expense',
        date: today,
        amount: body.amount === undefined || body.amount === null || body.amount === '' ? item.price : body.amount,
        account_id: body.account_id,
        category: body.category === undefined ? 'Shopping' : body.category,
        note: `Buy timer: ${item.name}`.slice(0, 500),
      });
      await checkAccountsExist(q, t);
      const [row] = await q.query(
        `INSERT INTO transactions (date, kind, amount, account_id, to_account_id, category, note, created_at)
         VALUES ($1, 'expense', $2, $3, NULL, $4, $5, $6) RETURNING id`,
        [t.date, t.amount, t.account_id, t.category, t.note, now().toISOString()],
      );
      await q.query(
        "UPDATE wishlist SET status = 'bought', decided_at = $1, transaction_id = $2 WHERE id = $3",
        [now().toISOString(), row.id, id],
      );
      return { item: await getWish(q, id), transaction: await getTransaction(q, row.id), early: !item.ready };
    });
  });

  // Skipping is allowed at any time; the price counts as money saved.
  route('POST', '/api/wishlist/(\\d+)/skip', async ({ params }) => {
    const id = v.id(params[0]);
    return db.transaction(async (q) => {
      const item = await getWish(q, id);
      if (item.status !== 'waiting') throw conflict(`${item.name} was already ${item.status}`);
      await q.query("UPDATE wishlist SET status = 'skipped', decided_at = $1 WHERE id = $2", [now().toISOString(), id]);
      return { item: await getWish(q, id), saved: await savedBySkipping(q) };
    });
  });

  // ---- Backup: export and restore ----------------------------------------------------------

  route('GET', '/api/export', async () => {
    const backup = {
      app: 'moneymind',
      version: 1,
      exported_at: now().toISOString(),
      settings: await db.query('SELECT key, value FROM settings ORDER BY key'),
      accounts: await db.query('SELECT * FROM accounts ORDER BY id'),
      transactions: await db.query('SELECT * FROM transactions ORDER BY id'),
      budgets: await db.query('SELECT * FROM budgets ORDER BY category'),
      wishlist: await db.query('SELECT * FROM wishlist ORDER BY id'),
    };
    return new Reply(backup, {
      headers: { 'Content-Disposition': `attachment; filename="moneymind-backup-${f.todayISO(now())}.json"` },
    });
  });

  // Replaces ALL data with the contents of a backup made by /api/export.
  route('POST', '/api/import', async ({ body }) => {
    if (body.app !== 'moneymind' || body.version !== 1) throw bad('this file is not a MoneyMind backup');
    for (const table of ['settings', 'accounts', 'transactions', 'budgets', 'wishlist']) {
      if (!Array.isArray(body[table])) throw bad(`the backup has no ${table} list`);
    }
    const rowError = (table, i, err) => bad(`${table} row ${i + 1}: ${err.message}`);

    const settings = {};
    body.settings.forEach((s, i) => {
      try {
        if (!(s.key in SETTING_PARSERS)) return;
        settings[s.key] = SETTING_PARSERS[s.key](JSON.parse(s.value));
      } catch (err) {
        throw rowError('settings', i, err);
      }
    });
    const accountIds = new Set();
    const accounts = body.accounts.map((a, i) => {
      try {
        const row = { id: v.id(a.id), ...parseAccount(a), created_at: isoTimestamp(a.created_at, 'created_at') };
        if (accountIds.has(row.id)) throw bad('duplicate id');
        accountIds.add(row.id);
        return row;
      } catch (err) {
        throw rowError('accounts', i, err);
      }
    });
    const transactionIds = new Set();
    const transactions = body.transactions.map((t, i) => {
      try {
        const row = { id: v.id(t.id), ...parseTransaction(t), created_at: isoTimestamp(t.created_at, 'created_at') };
        if (transactionIds.has(row.id)) throw bad('duplicate id');
        if (!accountIds.has(row.account_id) || (row.to_account_id && !accountIds.has(row.to_account_id))) {
          throw bad('refers to an account that is not in the backup');
        }
        transactionIds.add(row.id);
        return row;
      } catch (err) {
        throw rowError('transactions', i, err);
      }
    });
    const budgets = body.budgets.map((b, i) => {
      try {
        return { category: v.text(b.category, 'category', { required: true, max: 50 }), monthly_limit: v.cents(b.monthly_limit, 'monthly_limit') };
      } catch (err) {
        throw rowError('budgets', i, err);
      }
    });
    const wishIds = new Set();
    const wishlist = body.wishlist.map((w, i) => {
      try {
        const row = {
          id: v.id(w.id),
          ...parseWish(w),
          created_at: isoTimestamp(w.created_at, 'created_at'),
          unlock_at: isoTimestamp(w.unlock_at, 'unlock_at'),
          status: v.oneOf(w.status, 'status', ['waiting', 'bought', 'skipped']),
          decided_at: isoTimestamp(w.decided_at, 'decided_at', { required: false }),
          transaction_id: w.transaction_id ? v.id(w.transaction_id, 'transaction_id') : null,
        };
        if (wishIds.has(row.id)) throw bad('duplicate id');
        wishIds.add(row.id);
        if (row.transaction_id && !transactionIds.has(row.transaction_id)) row.transaction_id = null;
        return row;
      } catch (err) {
        throw rowError('wishlist', i, err);
      }
    });

    await db.transaction(async (q) => {
      for (const table of ['wishlist', 'transactions', 'budgets', 'accounts', 'settings']) await q.query(`DELETE FROM ${table}`);
      await saveSettings(q, settings);
      for (const a of accounts) {
        await q.query(
          `INSERT INTO accounts (id, name, kind, opening_balance, credit_limit, apr, due_day, interest_rate,
                                 goal_amount, goal_date, archived, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [a.id, a.name, a.kind, a.opening_balance, a.credit_limit, a.apr, a.due_day, a.interest_rate,
            a.goal_amount, a.goal_date, a.archived, a.created_at],
        );
      }
      for (const t of transactions) {
        await q.query(
          `INSERT INTO transactions (id, date, kind, amount, account_id, to_account_id, category, note, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [t.id, t.date, t.kind, t.amount, t.account_id, t.to_account_id, t.category, t.note, t.created_at],
        );
      }
      for (const b of budgets) {
        await q.query(
          `INSERT INTO budgets (category, monthly_limit) VALUES ($1, $2)
           ON CONFLICT (category) DO UPDATE SET monthly_limit = excluded.monthly_limit`,
          [b.category, b.monthly_limit],
        );
      }
      for (const w of wishlist) {
        await q.query(
          `INSERT INTO wishlist (id, name, price, url, note, created_at, unlock_at, status, decided_at, transaction_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [w.id, w.name, w.price, w.url, w.note, w.created_at, w.unlock_at, w.status, w.decided_at, w.transaction_id],
        );
      }
      // PostgreSQL id counters do not move when ids are inserted by hand: move them past the
      // highest restored id so the next new row does not collide. (SQLite does this itself.)
      if (db.dialect === 'pg') {
        for (const table of ['accounts', 'transactions', 'wishlist']) {
          await q.query(
            `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE(MAX(id), 0) + 1, false) FROM ${table}`,
          );
        }
      }
    });
    return {
      restored: {
        accounts: accounts.length,
        transactions: transactions.length,
        budgets: budgets.length,
        wishlist: wishlist.length,
      },
    };
  });

  return async function handle({ method, path, query, body }) {
    let pathMatched = false;
    for (const r of routes) {
      const match = r.pattern.exec(path);
      if (!match) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const result = await r.handler({ params: match.slice(1), query, body: body ?? {} });
      return result instanceof Reply ? result : new Reply(result);
    }
    if (pathMatched) throw new HttpError(405, 'Method not allowed');
    throw new HttpError(404, 'Not found');
  };
}
