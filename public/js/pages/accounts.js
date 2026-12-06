import { h, icon } from '../dom.js';
import { get } from '../api.js';
import { money, today, dateLabel, percent } from '../format.js';
import { card, empty, avatar, amountClass, progress } from '../ui.js';
import { KIND_LABELS, accountForm } from '../forms.js';

const GROUPS = [
  ['checking', 'Chequing', 'wallet'],
  ['cash', 'Cash', 'cash'],
  ['credit', 'Credit cards', 'card'],
  ['savings', 'Savings', 'piggy'],
];

export async function accounts(ctx) {
  const { accounts: list, totals } = await get(`/api/accounts?today=${today()}`);
  const showArchived = ctx.params.get('archived') === '1';
  const shown = list.filter((a) => showArchived || !a.archived);
  const after = (p) => p.then((r) => r && ctx.refresh());

  ctx.hero(
    h('p', { class: 'hero-label', text: 'Accounts' }),
    h('p', { class: `hero-amount${totals.net_worth < 0 ? ' negative' : ''}`, text: money(totals.net_worth) }),
    h('div', { class: 'hero-stats' },
      h('div', {}, h('span', { text: 'Cash' }), h('strong', { text: money(totals.cash) })),
      h('div', {}, h('span', { text: 'Savings' }), h('strong', { text: money(totals.savings) })),
      h('div', {}, h('span', { text: 'Debts' }), h('strong', { text: money(totals.debts) }))),
  );

  const toolbar = h('div', { class: 'toolbar' },
    h('label', { class: 'toggle' },
      h('input', { type: 'checkbox', checked: showArchived, onchange: (e) => ctx.navigate(e.target.checked ? '#/accounts?archived=1' : '#/accounts') }),
      h('span', { text: 'Show archived' })),
    h('button', { type: 'button', class: 'btn btn-primary', onclick: () => after(accountForm()) }, icon('plus'), 'Add account'));

  if (!list.length) return [toolbar, card(null, {}, empty('No accounts yet. Add your chequing account, credit cards and savings.'))];

  const sections = [toolbar];
  for (const [kind, title, iconName] of GROUPS) {
    const group = shown.filter((a) => a.kind === kind);
    if (!group.length) continue;
    const total = group.reduce((sum, a) => sum + a.balance, 0);
    sections.push(card(title, { action: h('span', { class: amountClass(total), text: kind === 'credit' ? `${money(-total)} owed` : money(total) }) },
      h('div', { class: 'list' }, group.map((a) => {
        let sub = KIND_LABELS[a.kind];
        if (a.kind === 'credit') {
          sub = [a.credit_limit ? `${percent(a.utilization)} of ${money(a.credit_limit)}` : null,
            a.next_due_date ? `due ${dateLabel(a.next_due_date, { weekday: false })}` : null, a.apr ? `${a.apr}% APR` : null].filter(Boolean).join(' · ') || sub;
        }
        if (a.kind === 'savings') {
          sub = [a.interest_rate ? `${a.interest_rate}%` : null, a.goal_amount ? `goal ${money(a.goal_amount)}` : null].filter(Boolean).join(' · ') || sub;
        }
        if (a.archived) sub = `Archived · ${sub}`;
        return h('div', { class: `account-item${a.archived ? ' archived' : ''}` },
          h('a', { class: 'list-row', href: `#/transactions?account=${a.id}` },
            avatar(a.name, iconName),
            h('div', { class: 'list-main' }, h('strong', { text: a.name }), h('small', { text: sub })),
            h('div', { class: 'list-right' },
              h('span', { class: amountClass(a.balance), text: a.kind === 'credit' ? money(a.owed) : money(a.balance) }),
              a.kind === 'credit' ? h('small', { text: 'owed' }) : null)),
          a.kind === 'credit' && a.credit_limit ? progress(a.utilization, { tone: a.utilization >= 70 ? 'bad' : a.utilization >= 30 ? 'warn' : 'good' }) : null,
          a.kind === 'savings' && a.goal_amount ? progress(a.goal_progress, { tone: 'good' }) : null,
          h('button', { type: 'button', class: 'icon-btn edit-btn', 'aria-label': `Edit ${a.name}`, onclick: () => after(accountForm(a)) }, icon('pencil')));
      }))));
  }
  return sections;
}
