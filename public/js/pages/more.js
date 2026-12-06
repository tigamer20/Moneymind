import { h, icon } from '../dom.js';
import { card } from '../ui.js';

export async function more(ctx) {
  ctx.hero(h('p', { class: 'hero-label', text: 'More' }), h('p', { class: 'hero-amount', text: 'Tools' }));
  const link = (href, iconName, title, sub) => h('a', { class: 'list-row', href },
    h('span', { class: 'avatar hue-2' }, icon(iconName)),
    h('div', { class: 'list-main' }, h('strong', { text: title }), h('small', { text: sub })),
    icon('right', 'icon chevron'));
  return [card(null, {}, h('div', { class: 'list' },
    link('#/budgets', 'pie', 'Budgets', 'Monthly limits per category'),
    link('#/calculator', 'calc', 'Hours calculator', 'What a purchase costs in work'),
    link('#/settings', 'gear', 'Settings', 'Wage, buy timer, currency, backup')))];
}
