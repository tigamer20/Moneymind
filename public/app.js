// MoneyMind single-page app: login screen, layout (green header, navigation) and hash router.

import { h, icon, logo } from './js/dom.js';
import { get, post, setUnauthorizedHandler } from './js/api.js';
import { setCurrency } from './js/format.js';
import { state } from './js/forms.js';
import { toast } from './js/ui.js';
import { dashboard } from './js/pages/dashboard.js';
import { accounts } from './js/pages/accounts.js';
import { transactions } from './js/pages/transactions.js';
import { budgets } from './js/pages/budgets.js';
import { timer } from './js/pages/timer.js';
import { calculator } from './js/pages/calculator.js';
import { settings } from './js/pages/settings.js';
import { more } from './js/pages/more.js';

const PAGES = {
  '': { render: dashboard, title: 'Home', icon: 'home', tab: true },
  accounts: { render: accounts, title: 'Accounts', icon: 'wallet', tab: true },
  transactions: { render: transactions, title: 'Transactions', icon: 'list', tab: true },
  budgets: { render: budgets, title: 'Budgets', icon: 'pie' },
  timer: { render: timer, title: 'Buy timer', icon: 'timer', tab: true },
  calculator: { render: calculator, title: 'Calculator', icon: 'calc' },
  settings: { render: settings, title: 'Settings', icon: 'gear' },
  more: { render: more, title: 'More', icon: 'more', tab: true, mobileOnly: true },
};

const root = document.getElementById('app');
let session = { authRequired: false, authenticated: true };
let cleanups = [];
let renderId = 0;

function showLogin(message) {
  cleanups.forEach((fn) => fn());
  cleanups = [];
  const input = h('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true, placeholder: 'Password' });
  const error = h('p', { class: 'form-error', role: 'alert', text: message || '' });
  const button = h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, icon('lock'), 'Log in');
  const form = h('form', { class: 'login-card' },
    h('div', { class: 'login-brand' }, logo('logo logo-big'), h('h1', { text: 'MoneyMind' })),
    h('p', { class: 'muted', text: 'Your personal budget. Enter your password to continue.' }),
    h('label', { for: 'password', class: 'visually-hidden', text: 'Password' }),
    input, error, button);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    button.disabled = true;
    try {
      await post('/api/login', { password: input.value });
      await start();
    } catch (err) {
      error.textContent = err.message;
      input.select();
    } finally {
      button.disabled = false;
    }
  });
  document.title = 'MoneyMind · Log in';
  root.replaceChildren(h('div', { class: 'login' }, form));
  input.focus();
}

async function logout() {
  await post('/api/logout').catch(() => {});
  showLogin();
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name, query = ''] = raw.split('?');
  return { name: name in PAGES ? name : '', params: new URLSearchParams(query) };
}

function shell() {
  const navLink = (key, page, cls) => h('a', { href: `#/${key}`, class: cls, dataset: { page: key } }, icon(page.icon), h('span', { text: page.title }));
  const desktopNav = h('nav', { class: 'mainnav', 'aria-label': 'Main' },
    Object.entries(PAGES).filter(([, p]) => !p.mobileOnly).map(([k, p]) => navLink(k, p, 'nav-link')));
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Main' },
    Object.entries(PAGES).filter(([, p]) => p.tab).map(([k, p]) => navLink(k, p, 'tab')));
  const hero = h('div', { class: 'hero' });
  const main = h('main', { class: 'content', id: 'main' });
  const header = h('header', { class: 'topbar' },
    h('div', { class: 'topbar-inner' },
      h('a', { class: 'brand', href: '#/' }, logo(), h('span', { text: 'MoneyMind' })),
      desktopNav,
      session.authRequired
        ? h('button', { type: 'button', class: 'icon-btn icon-btn-light', 'aria-label': 'Log out', title: 'Log out', onclick: logout }, icon('logout'))
        : h('span', { class: 'local-badge', title: 'APP_PASSWORD is not set, so login is off', text: 'Local mode' })),
    h('div', { class: 'hero-wrap' }, hero));
  root.replaceChildren(h('div', { class: 'app' }, header, main, tabbar));
  return { hero, main };
}

let layout = null;

async function route() {
  if (!layout) return;
  const { name, params } = parseHash();
  const page = PAGES[name];
  const id = ++renderId;
  cleanups.forEach((fn) => fn());
  cleanups = [];
  document.title = `MoneyMind · ${page.title}`;
  for (const link of root.querySelectorAll('[data-page]')) {
    const active = link.dataset.page === name || (name && link.dataset.page === 'more' && !PAGES[name].tab);
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  layout.main.setAttribute('aria-busy', 'true');
  const ctx = {
    params,
    session,
    logout,
    hero: (...children) => { if (id === renderId) layout.hero.replaceChildren(...children); },
    refresh: () => route(),
    navigate: (hash) => { if (location.hash === hash) route(); else location.hash = hash; },
    onCleanup: (fn) => cleanups.push(fn),
  };
  try {
    const content = await page.render(ctx);
    if (id !== renderId) return;
    layout.main.replaceChildren(...[content].flat(Infinity).filter(Boolean));
  } catch (err) {
    if (id !== renderId) return;
    if (err.status === 401) return;
    layout.main.replaceChildren(h('section', { class: 'card' }, h('p', { class: 'form-error', text: `Could not load this page: ${err.message}` }),
      h('button', { type: 'button', class: 'btn btn-ghost', text: 'Try again', onclick: () => route() })));
  } finally {
    layout.main.removeAttribute('aria-busy');
  }
  if (id === renderId) window.scrollTo(0, 0);
}

async function start() {
  session = await get('/api/session');
  if (session.authRequired && !session.authenticated) {
    layout = null;
    return showLogin();
  }
  state.settings = await get('/api/settings');
  setCurrency(state.settings.currency);
  layout = shell();
  await route();
}

setUnauthorizedHandler(() => {
  if (!layout) return;
  layout = null;
  showLogin('Your session ended. Please log in again.');
});
window.addEventListener('hashchange', route);
start().catch((err) => {
  root.replaceChildren(h('div', { class: 'login' }, h('div', { class: 'login-card' },
    h('h1', { text: 'MoneyMind' }),
    h('p', { class: 'form-error', text: `Cannot reach the server: ${err.message}` }),
    h('p', { class: 'muted', text: 'On the free plan the server sleeps when unused and takes up to a minute to wake. Reload in a moment.' }),
    h('button', { type: 'button', class: 'btn btn-primary', text: 'Reload', onclick: () => location.reload() }))));
  toast('Server unreachable', 'error');
});
