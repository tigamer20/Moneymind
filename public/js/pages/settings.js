import { h, icon } from '../dom.js';
import { get, put, post } from '../api.js';
import { money, parseMoney, centsToInput, monthlyIncome, setCurrency } from '../format.js';
import { card, toast, confirmDialog } from '../ui.js';
import { state } from '../forms.js';

const CURRENCIES = ['CAD', 'USD', 'EUR', 'GBP', 'AUD', 'CHF', 'JPY', 'MXN'];

export async function settings(ctx) {
  const s = await get('/api/settings');
  state.settings = s;

  ctx.hero(h('p', { class: 'hero-label', text: 'Settings' }), h('p', { class: 'hero-amount', text: 'Your profile' }),
    h('p', { class: 'hero-sub', text: 'Used for hours of work, budgets and the buy timer.' }));

  const field = (label, input, hint) => h('div', { class: 'field' }, h('label', { for: input.id, text: label }), input, hint ? h('small', { class: 'hint', text: hint }) : null);
  const wage = h('input', { id: 's-wage', type: 'text', inputmode: 'decimal', value: centsToInput(s.hourly_wage), placeholder: '25.00' });
  const hours = h('input', { id: 's-hours', type: 'number', min: 0, max: 168, step: 'any', value: s.hours_per_week });
  const income = h('input', { id: 's-income', type: 'text', inputmode: 'decimal', value: s.monthly_income ? centsToInput(s.monthly_income) : '' });
  const timer = h('input', { id: 's-timer', type: 'number', min: 0, max: 8760, step: 1, value: s.buy_timer_hours });
  const currency = h('select', { id: 's-currency' }, [...new Set([s.currency, ...CURRENCIES])].map((c) => h('option', { value: c, selected: c === s.currency, text: c })));
  const estimate = h('small', { class: 'hint' });
  const error = h('p', { class: 'form-error', role: 'alert' });

  const updateEstimate = () => {
    const w = parseMoney(wage.value);
    const est = monthlyIncome({ monthly_income: 0, hourly_wage: Number.isNaN(w) ? 0 : w || 0, hours_per_week: Number(hours.value) || 0 });
    estimate.textContent = est ? `Leave empty to use the estimate from your wage: ${money(est)} a month.` : 'Optional: what you take home per month.';
    income.placeholder = est ? centsToInput(est) : '';
  };
  wage.addEventListener('input', updateEstimate);
  hours.addEventListener('input', updateEstimate);
  updateEstimate();

  const form = h('form', { class: 'form', novalidate: true },
    field('Hourly wage (after tax)', wage, 'Take-home pay per hour. Used to show what purchases cost in hours of work.'),
    field('Hours worked per week', hours),
    h('div', { class: 'field' }, h('label', { for: 's-income', text: 'Monthly income' }), income, estimate),
    field('Buy timer default (hours)', timer, '48 hours is a good start. Big purchases deserve longer.'),
    field('Currency', currency),
    error,
    h('div', { class: 'row-actions' }, h('button', { type: 'submit', class: 'btn btn-primary', text: 'Save settings' })));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    try {
      const w = parseMoney(wage.value);
      const inc = parseMoney(income.value);
      if (Number.isNaN(w) || Number.isNaN(inc)) throw new Error('Enter amounts like 25.50');
      state.settings = await put('/api/settings', {
        hourly_wage: w || 0, hours_per_week: hours.value, monthly_income: inc || 0, buy_timer_hours: timer.value, currency: currency.value,
      });
      setCurrency(state.settings.currency);
      toast('Settings saved');
    } catch (err) {
      error.textContent = err.message;
    }
  });

  const restoreInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', id: 'restore-file' });
  restoreInput.addEventListener('change', async () => {
    const file = restoreInput.files[0];
    restoreInput.value = '';
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      const ok = await confirmDialog(`Restore the backup from ${backup.exported_at?.slice(0, 10) || 'this file'}? This REPLACES everything currently in MoneyMind.`,
        { title: 'Restore a backup', ok: 'Replace my data', danger: true });
      if (!ok) return;
      const { restored } = await post('/api/import', backup);
      toast(`Restored ${restored.accounts} accounts and ${restored.transactions} transactions`);
      state.settings = await get('/api/settings');
      setCurrency(state.settings.currency);
      ctx.refresh();
    } catch (err) {
      toast(err instanceof SyntaxError ? 'That file is not a MoneyMind backup' : err.message, 'error');
    }
  });

  return [
    card('Profile', {}, form),
    card('Backup', {},
      h('p', { class: 'muted', text: 'Download everything as a JSON file. Do it once a month and keep the file somewhere safe (cloud drive, USB key).' }),
      h('div', { class: 'row-actions' },
        h('a', { class: 'btn btn-primary', href: '/api/export', download: 'moneymind-backup.json' }, icon('download'), 'Download backup'),
        h('label', { class: 'btn btn-ghost', for: 'restore-file' }, icon('upload'), 'Restore a backup'),
        restoreInput)),
    ctx.session.authRequired ? card('Session', {},
      h('p', { class: 'muted', text: 'You stay logged in for 30 days on this device.' }),
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: ctx.logout }, icon('logout'), 'Log out')) : null,
  ];
}
