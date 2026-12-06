// Balances, transfers, credit card payments, the buy timer and backups, through the real HTTP API.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { nextDueDate, monthsUntil, decorateAccount, workHours } from '../src/finance.js';

let app;
let clock = new Date('2026-12-06T15:00:00Z');
before(async () => { app = await startApp({ now: () => clock }); });
after(() => app.close());

const balanceOf = async (id) => (await app.get(`/api/accounts/${id}?today=2026-12-06`)).data;

test('account balance = opening + income - expenses', async () => {
  const { status, data: acct } = await app.post('/api/accounts', { name: 'Chequing', kind: 'checking', opening_balance: 100000 });
  assert.equal(status, 201);
  assert.equal(acct.balance, 100000);
  await app.post('/api/transactions', { kind: 'income', amount: 250000, account_id: acct.id, category: 'Salary', date: '2026-12-01' });
  await app.post('/api/transactions', { kind: 'expense', amount: 12345, account_id: acct.id, category: 'Groceries', date: '2026-12-02' });
  assert.equal((await balanceOf(acct.id)).balance, 100000 + 250000 - 12345);
});

test('transfers move money between accounts and keep net worth unchanged', async () => {
  const a = (await app.post('/api/accounts', { name: 'From', kind: 'checking', opening_balance: 50000 })).data;
  const b = (await app.post('/api/accounts', { name: 'To', kind: 'savings', opening_balance: 0, goal_amount: 100000, goal_date: '2027-06-06' })).data;
  const before = (await app.get('/api/accounts')).data.totals.net_worth;
  const r = await app.post('/api/transactions', { kind: 'transfer', amount: 20000, account_id: a.id, to_account_id: b.id, date: '2026-12-03' });
  assert.equal(r.status, 201);
  assert.equal((await balanceOf(a.id)).balance, 30000);
  const savings = await balanceOf(b.id);
  assert.equal(savings.balance, 20000);
  assert.equal(savings.goal_progress, 20);
  assert.equal(savings.goal_months_left, 6);
  assert.equal(savings.goal_monthly_needed, Math.ceil(80000 / 6));
  assert.equal((await app.get('/api/accounts')).data.totals.net_worth, before);
  // Transfers are not income or spending.
  const summary = (await app.get('/api/summary?month=2026-12')).data;
  assert.equal(summary.by_category.some((c) => c.category === ''), false);
});

test('a transfer needs two different, existing accounts', async () => {
  const a = (await app.post('/api/accounts', { name: 'Solo', kind: 'cash' })).data;
  assert.equal((await app.post('/api/transactions', { kind: 'transfer', amount: 100, account_id: a.id, to_account_id: a.id, date: '2026-12-01' })).status, 400);
  assert.equal((await app.post('/api/transactions', { kind: 'transfer', amount: 100, account_id: a.id, date: '2026-12-01' })).status, 400);
  assert.equal((await app.post('/api/transactions', { kind: 'expense', amount: 100, account_id: 99999, date: '2026-12-01' })).status, 400);
  assert.equal((await app.post('/api/transactions', { kind: 'expense', amount: -5, account_id: a.id, date: '2026-12-01' })).status, 400);
  assert.equal((await app.post('/api/transactions', { kind: 'expense', amount: 100, account_id: a.id, date: '2026-02-30' })).status, 400);
});

test('credit card: purchases increase the amount owed, a payment (transfer) reduces it', async () => {
  const chq = (await app.post('/api/accounts', { name: 'Pay from', kind: 'checking', opening_balance: 200000 })).data;
  const card = (await app.post('/api/accounts', { name: 'Visa', kind: 'credit', opening_balance: -10000, credit_limit: 100000, apr: 24, due_day: 31 })).data;
  assert.equal(card.owed, 10000);
  await app.post('/api/transactions', { kind: 'expense', amount: 40000, account_id: card.id, category: 'Shopping', date: '2026-12-04' });
  let c = await balanceOf(card.id);
  assert.equal(c.balance, -50000);
  assert.equal(c.owed, 50000);
  assert.equal(c.utilization, 50);
  assert.equal(c.available_credit, 50000);
  assert.equal(c.monthly_interest_estimate, 1000); // 500.00 x 24% / 12
  assert.equal(c.next_due_date, '2026-12-31');
  await app.post('/api/transactions', { kind: 'transfer', amount: 30000, account_id: chq.id, to_account_id: card.id, date: '2026-12-05' });
  c = await balanceOf(card.id);
  assert.equal(c.owed, 20000);
  assert.equal((await balanceOf(chq.id)).balance, 170000);
  // The payment is not counted as spending.
  const list = (await app.get(`/api/transactions?account=${card.id}`)).data;
  assert.equal(list.length, 2);
  assert.equal(list[0].to_account_kind, 'credit');
});

test('editing and deleting transactions updates balances', async () => {
  const a = (await app.post('/api/accounts', { name: 'Edit me', kind: 'checking', opening_balance: 1000 })).data;
  const t = (await app.post('/api/transactions', { kind: 'expense', amount: 500, account_id: a.id, date: '2026-12-01' })).data;
  await app.put(`/api/transactions/${t.id}`, { kind: 'income', amount: 700, account_id: a.id, date: '2026-12-01' });
  assert.equal((await balanceOf(a.id)).balance, 1700);
  assert.equal((await app.del(`/api/transactions/${t.id}`)).status, 200);
  assert.equal((await balanceOf(a.id)).balance, 1000);
  assert.equal((await app.del(`/api/transactions/${t.id}`)).status, 404);
});

test('transactions filter by month', async () => {
  const a = (await app.post('/api/accounts', { name: 'Months', kind: 'cash' })).data;
  await app.post('/api/transactions', { kind: 'income', amount: 100, account_id: a.id, date: '2026-11-30' });
  await app.post('/api/transactions', { kind: 'income', amount: 200, account_id: a.id, date: '2027-01-01' });
  const dec = (await app.get(`/api/transactions?month=2026-12&account=${a.id}`)).data;
  assert.equal(dec.length, 0);
  const nov = (await app.get(`/api/transactions?month=2026-11&account=${a.id}`)).data;
  assert.deepEqual(nov.map((t) => t.amount), [100]);
  assert.equal((await app.get('/api/transactions?month=2026-13')).status, 400);
});

test('budgets and the monthly summary', async () => {
  assert.equal((await app.put('/api/budgets', { category: 'Groceries', monthly_limit: 10000 })).status, 200);
  await app.put('/api/budgets', { category: 'Groceries', monthly_limit: 20000 });
  await app.put('/api/budgets', { category: 'Fun', monthly_limit: 5000 });
  const s = (await app.get('/api/summary?month=2026-12')).data;
  const groceries = s.by_category.find((c) => c.category === 'Groceries');
  assert.equal(groceries.budget, 20000);
  assert.equal(groceries.spent, 12345);
  assert.equal(groceries.remaining, 20000 - 12345);
  assert.equal(s.by_category.find((c) => c.category === 'Fun').spent, 0);
  assert.equal(s.budget_total, 25000);
  assert.ok(s.income >= 250000);
  assert.equal(s.net, s.income - s.expenses);
  assert.equal((await app.del('/api/budgets/Fun')).status, 200);
  assert.equal((await app.del('/api/budgets/Fun')).status, 404);
});

test('buy timer: buying is refused before unlock unless forced, and creates an expense', async () => {
  await app.put('/api/settings', { buy_timer_hours: 48, hourly_wage: 2500 });
  const pay = (await app.post('/api/accounts', { name: 'Wish money', kind: 'checking', opening_balance: 100000 })).data;
  const item = (await app.post('/api/wishlist', { name: 'Headphones', price: 30000, url: 'https://example.com/x' })).data;
  assert.equal(item.status, 'waiting');
  assert.equal(item.ready, false);
  assert.equal(Date.parse(item.unlock_at) - Date.parse(item.created_at), 48 * 3600 * 1000);

  const refused = await app.post(`/api/wishlist/${item.id}/buy`, { account_id: pay.id });
  assert.equal(refused.status, 409);
  assert.equal((await balanceOf(pay.id)).balance, 100000);

  clock = new Date(clock.getTime() + 49 * 3600 * 1000);
  const listed = (await app.get('/api/wishlist')).data.items.find((i) => i.id === item.id);
  assert.equal(listed.ready, true);
  const bought = await app.post(`/api/wishlist/${item.id}/buy`, { account_id: pay.id, date: '2026-12-08' });
  assert.equal(bought.status, 200);
  assert.equal(bought.data.item.status, 'bought');
  assert.equal(bought.data.transaction.kind, 'expense');
  assert.equal(bought.data.transaction.amount, 30000);
  assert.equal(bought.data.item.transaction_id, bought.data.transaction.id);
  assert.equal((await balanceOf(pay.id)).balance, 70000);
  assert.equal((await app.post(`/api/wishlist/${item.id}/buy`, { account_id: pay.id })).status, 409);

  const early = (await app.post('/api/wishlist', { name: 'Impulse', price: 5000, wait_hours: 24 })).data;
  const forced = await app.post(`/api/wishlist/${early.id}/buy`, { account_id: pay.id, force: true });
  assert.equal(forced.status, 200);
  assert.equal(forced.data.early, true);
  assert.equal((await balanceOf(pay.id)).balance, 65000);
});

test('buy timer: skipping counts as money saved and creates no transaction', async () => {
  const before = (await app.get('/api/transactions')).data.length;
  const item = (await app.post('/api/wishlist', { name: 'Gadget', price: 12000 })).data;
  const skipped = await app.post(`/api/wishlist/${item.id}/skip`);
  assert.equal(skipped.status, 200);
  assert.equal(skipped.data.item.status, 'skipped');
  assert.deepEqual(skipped.data.saved, { count: 1, total: 12000 });
  assert.equal((await app.get('/api/transactions')).data.length, before);
  assert.equal((await app.post(`/api/wishlist/${item.id}/skip`)).status, 409);
  const wl = (await app.get('/api/wishlist')).data;
  assert.equal(wl.saved.total, 12000);
  assert.equal((await app.post('/api/wishlist', { name: 'Bad link', price: 100, url: 'javascript:alert(1)' })).status, 400);
});

test('settings validate and keep defaults', async () => {
  const s = (await app.get('/api/settings')).data;
  assert.equal(s.currency, 'CAD');
  assert.equal(s.buy_timer_hours, 48);
  assert.equal((await app.put('/api/settings', { currency: 'XYZ' })).status, 400);
  assert.equal((await app.put('/api/settings', { nope: 1 })).status, 400);
  assert.equal((await app.put('/api/settings', { hours_per_week: 200 })).status, 400);
});

test('export then import restores the same data', async () => {
  const exported = await app.get('/api/export');
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-disposition'), /attachment; filename="moneymind-backup-/);
  const backup = exported.data;
  const accountsBefore = (await app.get('/api/accounts')).data;

  await app.post('/api/accounts', { name: 'Added after backup', kind: 'cash' });
  const restored = await app.post('/api/import', backup);
  assert.equal(restored.status, 200);
  assert.equal(restored.data.restored.accounts, backup.accounts.length);
  assert.deepEqual((await app.get('/api/accounts')).data.totals, accountsBefore.totals);
  // New rows still get fresh ids after a restore.
  const fresh = await app.post('/api/accounts', { name: 'After restore', kind: 'cash' });
  assert.equal(fresh.status, 201);
  assert.ok(fresh.data.id > Math.max(...backup.accounts.map((a) => a.id)));
  assert.equal((await app.post('/api/import', { app: 'other' })).status, 400);
});

test('deleting an account deletes its transactions', async () => {
  const a = (await app.post('/api/accounts', { name: 'Temp', kind: 'cash' })).data;
  await app.post('/api/transactions', { kind: 'income', amount: 100, account_id: a.id, date: '2026-12-01' });
  assert.equal((await app.del(`/api/accounts/${a.id}`)).status, 200);
  assert.equal((await app.get(`/api/transactions?account=${a.id}`)).data.length, 0);
  assert.equal((await app.get(`/api/accounts/${a.id}`)).status, 404);
});

test('finance helpers', () => {
  assert.equal(nextDueDate(15, '2026-12-06'), '2026-12-15');
  assert.equal(nextDueDate(5, '2026-12-06'), '2027-01-05');
  assert.equal(nextDueDate(31, '2027-02-10'), '2027-02-28');
  assert.equal(nextDueDate(6, '2026-12-06'), '2026-12-06');
  assert.equal(monthsUntil('2026-12-06', '2026-12-20'), 1);
  assert.equal(monthsUntil('2026-12-06', '2026-11-20'), 0);
  const overdue = decorateAccount({ kind: 'savings', balance: 500, goal_amount: 1000, goal_date: '2026-01-01' }, '2026-12-06');
  assert.equal(overdue.goal_overdue, true);
  assert.equal(overdue.goal_monthly_needed, 500);
  assert.equal(workHours(5000, 2500), 2);
  assert.equal(workHours(5000, 0), null);
});
