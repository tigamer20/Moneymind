import { h, icon } from '../dom.js';
import { get, put, del } from '../api.js';
import { money, currentMonth, shiftMonth, monthLabel, workHours, hoursText } from '../format.js';
import { card, empty, progress, formDialog, confirmDialog, toast } from '../ui.js';
import { state, EXPENSE_CATEGORIES } from '../forms.js';

function budgetForm(existing, category = '') {
  return formDialog({
    title: existing ? `Budget for ${existing.category}` : 'Set a monthly budget',
    fields: [
      { name: 'category', label: 'Category', value: existing?.category || category, required: true, suggestions: EXPENSE_CATEGORIES, maxlength: 50 },
      { name: 'monthly_limit', label: 'Monthly limit', type: 'money', value: existing?.budget ?? undefined, required: true },
    ],
    extra: existing ? [{
      label: 'Remove budget', danger: true,
      onClick: async () => {
        if (!(await confirmDialog(`Remove the budget for ${existing.category}? Transactions are kept.`, { ok: 'Remove', danger: true }))) return false;
        await del(`/api/budgets/${encodeURIComponent(existing.category)}`);
        toast('Budget removed');
        return 'deleted';
      },
    }] : [],
    onSubmit: async (v) => {
      const saved = await put('/api/budgets', v);
      toast('Budget saved');
      return saved;
    },
  });
}

export async function budgets(ctx) {
  const month = ctx.params.get('month') || currentMonth();
  const summary = await get(`/api/summary?month=${month}`);
  const after = (p) => p.then((r) => r && ctx.refresh());
  const budgeted = summary.by_category.filter((c) => c.budget !== null);
  const unbudgeted = summary.by_category.filter((c) => c.budget === null);
  const left = summary.budget_total - summary.budgeted_spent;

  ctx.hero(
    h('p', { class: 'hero-label', text: `Budgets · ${monthLabel(month)}` }),
    h('p', { class: `hero-amount${left < 0 ? ' negative' : ''}`, text: summary.budget_total ? `${money(Math.abs(left))} ${left < 0 ? 'over' : 'left'}` : money(summary.expenses) }),
    h('div', { class: 'hero-stats' },
      h('div', {}, h('span', { text: 'Budgeted' }), h('strong', { text: money(summary.budget_total) })),
      h('div', {}, h('span', { text: 'Spent' }), h('strong', { text: money(summary.expenses) })),
      h('div', {}, h('span', { text: 'Income' }), h('strong', { text: money(summary.income) }))),
  );

  const toolbar = h('div', { class: 'toolbar' },
    h('div', { class: 'month-nav' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Previous month', onclick: () => ctx.navigate(`#/budgets?month=${shiftMonth(month, -1)}`) }, icon('left')),
      h('strong', { text: monthLabel(month) }),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Next month', onclick: () => ctx.navigate(`#/budgets?month=${shiftMonth(month, 1)}`) }, icon('right'))),
    h('button', { type: 'button', class: 'btn btn-primary', onclick: () => after(budgetForm()) }, icon('plus'), 'Set budget'));

  const line = (c) => h('button', { type: 'button', class: 'budget-row', onclick: () => after(budgetForm(c)) },
    h('div', { class: 'meta-line' }, h('strong', { text: c.category }), h('span', { text: `${money(c.spent)} of ${money(c.budget)}` })),
    progress(c.percent, { label: c.category }),
    h('div', { class: 'meta-line small' },
      h('span', { class: c.over ? 'negative' : '', text: c.over ? `${money(-c.remaining)} over budget` : `${money(c.remaining)} left` }),
      h('span', { text: state.settings.hourly_wage ? hoursText(workHours(c.spent, state.settings)) : `${Math.round(c.percent)}%` })));

  return [
    toolbar,
    card('Budgeted categories', {}, budgeted.length ? h('div', { class: 'budget-list' }, budgeted.map(line)) : empty('No budgets yet. Pick a category and a monthly limit.')),
    unbudgeted.length ? card('Spending without a budget', {}, h('div', { class: 'list' }, unbudgeted.map((c) => h('div', { class: 'list-row' },
      h('div', { class: 'list-main' }, h('strong', { text: c.category || 'Uncategorized' })),
      h('span', { class: 'amount', text: money(c.spent) }),
      c.category ? h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: 'Set budget', onclick: () => after(budgetForm(null, c.category)) }) : null)))) : null,
  ];
}
