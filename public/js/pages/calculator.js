import { h, icon } from '../dom.js';
import { money, parseMoney, hoursPerDay, monthlyIncome } from '../format.js';
import { card } from '../ui.js';
import { state, wishForm } from '../forms.js';

export async function calculator(ctx) {
  const s = state.settings;
  ctx.hero(
    h('p', { class: 'hero-label', text: 'Hours calculator' }),
    h('p', { class: 'hero-amount', text: 'What does it really cost?' }),
    h('p', { class: 'hero-sub', text: s.hourly_wage ? `At ${money(s.hourly_wage)} an hour, ${s.hours_per_week} h a week` : 'Set your hourly wage in Settings first.' }),
  );

  if (!s.hourly_wage) {
    return [card(null, {}, h('p', { class: 'muted', text: 'MoneyMind needs your hourly wage to turn prices into hours of work. Use your take-home (after tax) wage for the most honest answer.' }),
      h('a', { class: 'btn btn-primary', href: '#/settings', text: 'Go to Settings' }))];
  }

  const input = h('input', { id: 'calc-price', type: 'text', inputmode: 'decimal', placeholder: '0.00', class: 'calc-input', autocomplete: 'off' });
  const out = {
    hours: h('strong', { text: '—' }),
    days: h('strong', { text: '—' }),
    weeks: h('strong', { text: '—' }),
    income: h('strong', { text: '—' }),
  };
  const sentence = h('p', { class: 'calc-sentence' });
  const income = monthlyIncome(s);
  const perDay = hoursPerDay(s);

  const update = () => {
    const cents = parseMoney(input.value);
    if (!cents || Number.isNaN(cents) || cents < 0) {
      for (const el of Object.values(out)) el.textContent = '—';
      sentence.textContent = 'Type a price to see how long you would work for it.';
      return;
    }
    const hours = cents / s.hourly_wage;
    const days = hours / perDay;
    out.hours.textContent = hours < 1 ? `${Math.round(hours * 60)} min` : `${hours.toFixed(1)} h`;
    out.days.textContent = days.toFixed(1);
    out.weeks.textContent = s.hours_per_week ? (hours / s.hours_per_week).toFixed(2) : '—';
    out.income.textContent = income ? `${((cents / income) * 100).toFixed(1)}%` : '—';
    const h1 = Math.floor(hours);
    const m = Math.round((hours - h1) * 60);
    sentence.textContent = `${money(cents)} = ${h1 ? `${h1} h ` : ''}${m ? `${m} min ` : ''}of your working life.`;
  };
  input.addEventListener('input', update);
  update();
  setTimeout(() => input.focus(), 0);

  const tile = (label, el, sub) => h('div', { class: 'tile' }, h('span', { text: label }), el, sub ? h('small', { text: sub }) : null);

  return [card(null, { className: 'calc' },
    h('label', { for: 'calc-price', class: 'calc-label', text: 'Price' }),
    h('div', { class: 'input-group input-big' }, h('span', { class: 'input-prefix', text: '$' }), input),
    sentence,
    h('div', { class: 'tiles' },
      tile('Hours of work', out.hours),
      tile('Days of work', out.days, `${perDay.toFixed(1)} h a day`),
      tile('Weeks of work', out.weeks),
      tile('Of monthly income', out.income, income ? money(income) : 'set income in Settings')),
    h('div', { class: 'row-actions' },
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => wishForm().then((r) => r && ctx.navigate('#/timer')) }, icon('timer'), 'Still want it? Start a buy timer')))];
}
