import { h, icon } from '../dom.js';
import { get } from '../api.js';
import { money, today, currentMonth, monthLabel, dateLabel, relativeDay, workHours, hoursText, percent } from '../format.js';
import { card, progress, empty, amountClass, avatar } from '../ui.js';
import { state, KIND_LABELS, accountForm, transactionForm, payCardForm, wishForm, buyForm, skipItem } from '../forms.js';
import { transactionRow } from './transactions.js';

export async function dashboard(ctx) {
  const [accountsData, summary, recent, wishlist] = await Promise.all([
    get(`/api/accounts?today=${today()}`),
    get(`/api/summary?month=${currentMonth()}`),
    get('/api/transactions?limit=6'),
    get('/api/wishlist'),
  ]);
  const { accounts, totals } = accountsData;
  const s = state.settings;
  const visible = accounts.filter((a) => !a.archived);
  const everyday = visible.filter((a) => a.kind === 'checking' || a.kind === 'cash');
  const cards = visible.filter((a) => a.kind === 'credit');
  const savings = visible.filter((a) => a.kind === 'savings');
  const ready = wishlist.items.filter((i) => i.ready);
  const waiting = wishlist.items.filter((i) => i.status === 'waiting' && !i.ready);

  const hour = new Date().getHours();
  ctx.hero(
    h('p', { class: 'hero-kicker', text: hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening' }),
    h('p', { class: 'hero-label', text: 'Net worth' }),
    h('p', { class: `hero-amount${totals.net_worth < 0 ? ' negative' : ''}`, text: money(totals.net_worth) }),
    h('div', { class: 'hero-stats' },
      h('div', {}, h('span', { text: 'Assets' }), h('strong', { text: money(totals.assets) })),
      h('div', {}, h('span', { text: 'Debts' }), h('strong', { text: money(totals.debts) })),
      h('div', {}, h('span', { text: 'Cash' }), h('strong', { text: money(totals.cash) }))),
  );

  const action = (label, iconName, onClick) => h('button', { type: 'button', class: 'quick', onclick: onClick },
    h('span', { class: 'quick-icon' }, icon(iconName)), h('span', { text: label }));
  const after = (promise) => promise.then((r) => r && ctx.refresh());

  const quick = h('div', { class: 'quick-actions' },
    action('Expense', 'down', () => after(transactionForm(null, { kind: 'expense' }))),
    action('Income', 'up', () => after(transactionForm(null, { kind: 'income' }))),
    action('Transfer', 'arrows', () => after(transactionForm(null, { kind: 'transfer', title: 'Transfer between accounts' }))),
    action('Pay a card', 'card', () => after(payCardForm())),
    action('Buy timer', 'timer', () => after(wishForm())),
  );

  if (!accounts.length) {
    return [quick, card('Welcome to MoneyMind', {},
      h('p', { class: 'muted', text: 'Start by adding your accounts: your chequing account, your credit card, your savings. Enter what each one holds today.' }),
      !s.hourly_wage ? h('p', { class: 'muted', text: 'Then set your hourly wage in Settings so MoneyMind can show what each purchase costs in hours of work.' }) : null,
      h('div', { class: 'row-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => after(accountForm()) }, icon('plus'), 'Add my first account'),
        h('a', { class: 'btn btn-ghost', href: '#/settings', text: 'Settings' })))];
  }

  const accountRow = (a, right, sub) => h('a', { class: 'list-row', href: `#/transactions?account=${a.id}` },
    avatar(a.name, a.kind === 'credit' ? 'card' : a.kind === 'savings' ? 'piggy' : a.kind === 'cash' ? 'cash' : 'wallet'),
    h('div', { class: 'list-main' }, h('strong', { text: a.name }), h('small', { text: sub || KIND_LABELS[a.kind] })),
    right);

  const sections = [quick];

  sections.push(card('My accounts', { action: h('a', { href: '#/accounts', class: 'link', text: 'All accounts' }) },
    everyday.length
      ? h('div', { class: 'list' }, everyday.map((a) => accountRow(a, h('span', { class: amountClass(a.balance), text: money(a.balance) }))))
      : empty('No chequing or cash account yet.'),
    everyday.length > 1 ? h('div', { class: 'card-total' }, h('span', { text: 'Total' }), h('strong', { text: money(totals.cash) })) : null));

  if (cards.length) {
    sections.push(card('Credit cards', {}, h('div', { class: 'list' }, cards.map((c) => h('div', { class: 'credit' },
      accountRow(c, h('div', { class: 'list-right' },
        h('span', { class: c.owed ? 'amount negative' : 'amount', text: money(c.owed) }),
        h('small', { text: 'owed' })),
      c.next_due_date ? `Due ${dateLabel(c.next_due_date, { weekday: false })} · ${c.days_until_due === 0 ? 'today' : `in ${c.days_until_due} day${c.days_until_due === 1 ? '' : 's'}`}` : 'Credit card'),
      c.credit_limit ? h('div', { class: 'credit-meta' },
        progress(c.utilization, { tone: c.utilization >= 70 ? 'bad' : c.utilization >= 30 ? 'warn' : 'good', label: 'Utilization' }),
        h('div', { class: 'meta-line' },
          h('span', { text: `${percent(c.utilization)} of ${money(c.credit_limit)} used` }),
          h('span', { text: `${money(c.available_credit)} available` }))) : null,
      c.owed && c.apr ? h('p', { class: 'note-line', text: `Interest if unpaid: about ${money(c.monthly_interest_estimate)} a month at ${c.apr}% APR.` }) : null,
    )))));
  }

  if (savings.length) {
    sections.push(card('Savings', {}, h('div', { class: 'list' }, savings.map((a) => h('div', { class: 'credit' },
      accountRow(a, h('span', { class: amountClass(a.balance), text: money(a.balance) }),
        a.goal_amount ? `Goal ${money(a.goal_amount)}${a.goal_date ? ` by ${dateLabel(a.goal_date, { weekday: false, year: true })}` : ''}` : 'Savings'),
      a.goal_amount ? h('div', { class: 'credit-meta' },
        progress(a.goal_progress, { tone: 'good', label: 'Goal progress' }),
        h('div', { class: 'meta-line' },
          h('span', { text: `${percent(a.goal_progress)} reached` }),
          h('span', {
            text: a.goal_remaining === 0 ? 'Goal reached!'
              : a.goal_monthly_needed === null ? `${money(a.goal_remaining)} to go`
                : a.goal_overdue ? `${money(a.goal_remaining)} still needed (date passed)`
                  : `Save ${money(a.goal_monthly_needed)}/month`,
          }))) : null,
    )))));
  }

  const budgeted = summary.by_category.filter((c) => c.budget !== null).slice(0, 5);
  sections.push(card(`This month · ${monthLabel(summary.month)}`, { action: h('a', { href: '#/budgets', class: 'link', text: 'Budgets' }) },
    h('div', { class: 'month-stats' },
      h('div', {}, h('span', { text: 'Money in' }), h('strong', { class: 'amount positive', text: money(summary.income) })),
      h('div', {}, h('span', { text: 'Money out' }), h('strong', { class: 'amount', text: money(summary.expenses) })),
      h('div', {}, h('span', { text: 'Left over' }), h('strong', { class: amountClass(summary.net), text: money(summary.net) }))),
    budgeted.length
      ? h('div', { class: 'budget-mini' }, budgeted.map((c) => h('div', { class: 'budget-line' },
        h('div', { class: 'meta-line' }, h('span', { text: c.category }), h('span', { text: `${money(c.spent)} / ${money(c.budget)}` })),
        progress(c.percent, { label: c.category }))))
      : h('p', { class: 'muted', text: 'Set monthly budgets per category to see how you are doing.' })));

  if (ready.length || waiting.length) {
    sections.push(card('Buy timer', { action: h('a', { href: '#/timer', class: 'link', text: 'Open' }) },
      ready.length ? h('div', { class: 'list' }, ready.map((item) => h('div', { class: 'list-row' },
        avatar(item.name, 'bag'),
        h('div', { class: 'list-main' }, h('strong', { text: item.name }),
          h('small', { text: `${money(item.price)}${s.hourly_wage ? ` · ${hoursText(workHours(item.price, s))}` : ''} · Ready` })),
        h('div', { class: 'row-buttons' },
          h('button', { class: 'btn btn-small btn-ghost', type: 'button', text: 'Skip', onclick: () => after(skipItem(item)) }),
          h('button', { class: 'btn btn-small btn-primary', type: 'button', text: 'Buy', onclick: () => after(buyForm(item)) })))))
        : null,
      waiting.length ? h('p', { class: 'muted', text: `${waiting.length} item${waiting.length === 1 ? '' : 's'} still cooling off.` }) : null));
  }

  sections.push(card('Recent transactions', { action: h('a', { href: '#/transactions', class: 'link', text: 'See all' }) },
    recent.length
      ? h('div', { class: 'list' }, recent.map((t) => transactionRow(t, { onEdit: () => after(transactionForm(t)), showDate: relativeDay(t.date) })))
      : empty('No transactions yet.')));

  return sections;
}
