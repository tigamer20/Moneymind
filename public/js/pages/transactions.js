import { h, icon } from '../dom.js';
import { get } from '../api.js';
import { money, currentMonth, shiftMonth, monthLabel, relativeDay, workHours, hoursText } from '../format.js';
import { card, empty, avatar } from '../ui.js';
import { state, transactionForm, loadAccounts, KIND_LABELS } from '../forms.js';

// One line of the transaction list. `perspective` is the account being viewed, which decides
// whether a transfer shows as money in or out.
export function transactionRow(t, { onEdit, perspective, showDate } = {}) {
  let sign = 0;
  let title = t.note || t.category || 'Uncategorized';
  let sub = t.account_name;
  let iconName = null;
  if (t.kind === 'income') sign = 1;
  if (t.kind === 'expense') sign = -1;
  if (t.kind === 'transfer') {
    const payment = t.to_account_kind === 'credit';
    title = t.note || (payment ? `Payment to ${t.to_account_name}` : `Transfer to ${t.to_account_name}`);
    sub = `${t.account_name} → ${t.to_account_name}`;
    iconName = payment ? 'card' : 'arrows';
    if (perspective) sign = Number(perspective) === t.to_account_id ? 1 : -1;
  }
  if (t.kind !== 'transfer' && t.note && t.category) sub = `${t.category} · ${t.account_name}`;
  const hours = t.kind === 'expense' ? workHours(t.amount, state.settings) : null;
  return h('button', { type: 'button', class: 'list-row tx', onclick: onEdit },
    avatar(t.kind === 'transfer' ? 'T' : t.category || '?', iconName),
    h('div', { class: 'list-main' },
      h('strong', { text: title }),
      h('small', { text: showDate ? `${showDate} · ${sub}` : sub })),
    h('div', { class: 'list-right' },
      h('span', {
        class: `amount${sign > 0 ? ' positive' : ''}${t.kind === 'transfer' && !perspective ? ' neutral' : ''}`,
        text: `${sign > 0 ? '+' : sign < 0 ? '−' : ''}${money(t.amount)}`,
      }),
      hours !== null ? h('small', { class: 'hours', text: hoursText(hours) }) : null));
}

export async function transactions(ctx) {
  const month = ctx.params.get('month') || currentMonth();
  const accountId = ctx.params.get('account') || '';
  const query = new URLSearchParams({ month });
  if (accountId) query.set('account', accountId);
  const [list, accounts] = await Promise.all([get(`/api/transactions?${query}`), loadAccounts()]);
  const account = accounts.find((a) => String(a.id) === accountId);

  const go = (changes) => {
    const p = new URLSearchParams({ month, ...(accountId ? { account: accountId } : {}), ...changes });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    ctx.navigate(`#/transactions?${p}`);
  };

  let moneyIn = 0;
  let moneyOut = 0;
  for (const t of list) {
    if (t.kind === 'income') moneyIn += t.amount;
    else if (t.kind === 'expense') moneyOut += t.amount;
    else if (account) {
      if (t.to_account_id === account.id) moneyIn += t.amount;
      else moneyOut += t.amount;
    }
  }

  ctx.hero(
    h('p', { class: 'hero-label', text: account ? `${account.name} · ${KIND_LABELS[account.kind]}` : 'Transactions' }),
    account
      ? h('p', { class: `hero-amount${account.balance < 0 ? ' negative' : ''}`, text: account.kind === 'credit' ? `${money(account.owed)} owed` : money(account.balance) })
      : h('p', { class: 'hero-amount', text: monthLabel(month) }),
    h('div', { class: 'hero-stats' },
      h('div', {}, h('span', { text: 'In' }), h('strong', { text: money(moneyIn) })),
      h('div', {}, h('span', { text: 'Out' }), h('strong', { text: money(moneyOut) })),
      h('div', {}, h('span', { text: 'Net' }), h('strong', { text: money(moneyIn - moneyOut) }))),
  );

  const toolbar = h('div', { class: 'toolbar' },
    h('div', { class: 'month-nav' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Previous month', onclick: () => go({ month: shiftMonth(month, -1) }) }, icon('left')),
      h('strong', { text: monthLabel(month) }),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Next month', onclick: () => go({ month: shiftMonth(month, 1) }) }, icon('right'))),
    h('select', { class: 'select-compact', 'aria-label': 'Account', onchange: (e) => go({ account: e.target.value }) },
      h('option', { value: '', text: 'All accounts' }),
      accounts.map((a) => h('option', { value: a.id, selected: String(a.id) === accountId, text: a.name }))),
    h('button', { type: 'button', class: 'btn btn-primary', onclick: () => transactionForm(null, accountId ? { account_id: Number(accountId) } : {}).then((r) => r && ctx.refresh()) },
      icon('plus'), 'Add'));

  // Group by day, like a bank statement.
  const groups = new Map();
  for (const t of list) {
    if (!groups.has(t.date)) groups.set(t.date, []);
    groups.get(t.date).push(t);
  }

  return [
    toolbar,
    list.length
      ? card(null, { className: 'statement' }, [...groups].map(([date, items]) => [
        h('div', { class: 'day-head', text: relativeDay(date) }),
        h('div', { class: 'list' }, items.map((t) => transactionRow(t, { perspective: accountId, onEdit: () => transactionForm(t).then((r) => r && ctx.refresh()) }))),
      ]))
      : card(null, {}, empty(`No transactions in ${monthLabel(month)}${account ? ` for ${account.name}` : ''}.`)),
  ];
}
