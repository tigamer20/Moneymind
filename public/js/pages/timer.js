import { h, icon } from '../dom.js';
import { get, del } from '../api.js';
import { money, countdown, workHours, hoursText, hoursPerDay, dateLabel } from '../format.js';
import { card, empty, avatar, progress, confirmDialog, toast } from '../ui.js';
import { state, wishForm, buyForm, skipItem } from '../forms.js';

export async function timer(ctx) {
  const data = await get('/api/wishlist');
  // Use the server clock for countdowns, in case this device's clock is off.
  const offset = Date.parse(data.now) - Date.now();
  const s = state.settings;
  const after = (p) => p.then((r) => r && ctx.refresh());
  const waiting = data.items.filter((i) => i.status === 'waiting');
  const decided = data.items.filter((i) => i.status !== 'waiting');
  const savedHours = workHours(data.saved.total, s);

  ctx.hero(
    h('p', { class: 'hero-label', text: 'Buy timer' }),
    h('p', { class: 'hero-amount', text: money(data.saved.total) }),
    h('p', { class: 'hero-sub', text: `saved by skipping ${data.saved.count} purchase${data.saved.count === 1 ? '' : 's'}${savedHours ? ` · ${hoursText(savedHours)} you did not have to do` : ''}` }),
  );

  const toolbar = h('div', { class: 'toolbar' },
    h('p', { class: 'muted toolbar-text', text: `Wait ${s.buy_timer_hours} h before buying anything you want but do not need.` }),
    h('button', { type: 'button', class: 'btn btn-primary', onclick: () => after(wishForm()) }, icon('plus'), 'Add item'));

  const tickers = [];
  const item = (w) => {
    const hours = workHours(w.price, s);
    const created = Date.parse(w.created_at);
    const unlock = Date.parse(w.unlock_at);
    const clock = h('span', { class: 'countdown' });
    const bar = progress(0, { tone: 'good', label: 'Waiting time' });
    const status = h('div', { class: 'row-buttons' });
    const tick = () => {
      const left = unlock - (Date.now() + offset);
      clock.textContent = left > 0 ? countdown(left) : 'Ready to decide';
      clock.classList.toggle('ready', left <= 0);
      const total = unlock - created;
      bar.firstChild.style.width = `${total > 0 ? Math.min(100, ((total - Math.max(0, left)) / total) * 100) : 100}%`;
      if (left <= 0 && !w.ready) { w.ready = true; renderButtons(); }
    };
    const renderButtons = () => status.replaceChildren(
      h('button', { type: 'button', class: 'btn btn-small btn-ghost', text: 'Skip', onclick: () => after(skipItem(w)) }),
      h('button', { type: 'button', class: `btn btn-small ${w.ready ? 'btn-primary' : 'btn-ghost'}`, text: w.ready ? 'Buy' : 'Buy early', onclick: () => after(buyForm(w)) }));
    renderButtons();
    tick();
    tickers.push(tick);
    return h('div', { class: `wish${w.ready ? ' wish-ready' : ''}` },
      h('div', { class: 'list-row' },
        avatar(w.name, 'bag'),
        h('div', { class: 'list-main' },
          h('strong', { text: w.name }),
          h('small', { text: [money(w.price), hours !== null ? `${hoursText(hours)} (${(hours / hoursPerDay(s)).toFixed(1)} days)` : 'set your wage to see hours'].join(' · ') })),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Edit ${w.name}`, onclick: () => after(wishForm(w)) }, icon('pencil'))),
      w.note ? h('p', { class: 'note-line', text: `“${w.note}”` }) : null,
      w.url ? h('a', { class: 'note-line link', href: w.url, target: '_blank', rel: 'noopener noreferrer', text: new URL(w.url).hostname }) : null,
      h('div', { class: 'wish-timer' }, icon('timer'), clock, bar),
      status);
  };

  const interval = setInterval(() => tickers.forEach((t) => t()), 1000);
  ctx.onCleanup(() => clearInterval(interval));

  const historyRow = (w) => h('div', { class: 'list-row' },
    avatar(w.name, w.status === 'skipped' ? 'check' : 'bag'),
    h('div', { class: 'list-main' },
      h('strong', { text: w.name }),
      h('small', { text: `${w.status === 'skipped' ? 'Skipped' : 'Bought'} ${dateLabel(w.decided_at?.slice(0, 10), { weekday: false, year: true })}` })),
    h('span', { class: `amount${w.status === 'skipped' ? ' positive' : ''}`, text: w.status === 'skipped' ? `+${money(w.price)} saved` : money(w.price) }),
    h('button', {
      type: 'button', class: 'icon-btn', 'aria-label': `Remove ${w.name}`,
      onclick: async () => {
        if (!(await confirmDialog(`Remove ${w.name} from the history?${w.status === 'bought' ? ' The expense stays in your transactions.' : ''}`, { ok: 'Remove', danger: true }))) return;
        await del(`/api/wishlist/${w.id}`);
        toast('Removed');
        ctx.refresh();
      },
    }, icon('x')));

  return [
    toolbar,
    card('Cooling off', {}, waiting.length ? h('div', { class: 'wish-list' }, waiting.map(item)) : empty('Nothing waiting. Next time you want to buy something, add it here first.')),
    decided.length ? card('History', {}, h('div', { class: 'list' }, decided.map(historyRow))) : null,
  ];
}
