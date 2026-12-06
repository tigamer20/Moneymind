// Formatting and parsing of money, dates and hours of work. Money is always integer cents.

let currency = 'CAD';
let formatter = new Intl.NumberFormat('en-CA', { style: 'currency', currency });

export function setCurrency(code) {
  currency = code || 'CAD';
  formatter = new Intl.NumberFormat('en-CA', { style: 'currency', currency });
}

export function money(cents, { sign = false } = {}) {
  const text = formatter.format((cents || 0) / 100);
  return sign && cents > 0 ? `+${text}` : text;
}

// "1 234,56", "1,234.56", "$12" and "12.5" all work. Returns cents, null when empty, NaN when invalid.
export function parseMoney(input) {
  let s = String(input ?? '').trim().replace(/[\s$ ]|CAD|USD/gi, '');
  if (!s) return null;
  if (s.includes(',') && !s.includes('.')) s = /,\d{1,2}$/.test(s) ? s.replace(/,(?=\d{1,2}$)/, '.').replace(/,/g, '') : s.replace(/,/g, '');
  else s = s.replace(/,/g, '');
  if (!/^-?\d+(\.\d{0,2})?$/.test(s)) return NaN;
  const negative = s.startsWith('-');
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return negative ? -cents : cents;
}

export const centsToInput = (cents) => (cents === null || cents === undefined ? '' : (cents / 100).toFixed(2));

const pad = (n) => String(n).padStart(2, '0');
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const currentMonth = () => today().slice(0, 7);

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

export function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function dateLabel(iso, { weekday = true, year = false } = {}) {
  if (!iso) return '';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString('en-CA', {
    weekday: weekday ? 'short' : undefined, month: 'short', day: 'numeric', year: year ? 'numeric' : undefined, timeZone: 'UTC',
  });
}

export function relativeDay(iso) {
  const t = today();
  if (iso === t) return 'Today';
  const y = new Date(`${t}T00:00:00Z`);
  y.setUTCDate(y.getUTCDate() - 1);
  if (iso === y.toISOString().slice(0, 10)) return 'Yesterday';
  return dateLabel(iso, { year: iso.slice(0, 4) !== t.slice(0, 4) });
}

// Hours of work to earn `cents`, or null without a wage.
export function workHours(cents, settings) {
  if (!settings?.hourly_wage) return null;
  return Math.abs(cents) / settings.hourly_wage;
}

export function hoursText(hours) {
  if (hours === null || hours === undefined) return '';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min of work`;
  const rounded = hours < 10 ? Math.round(hours * 10) / 10 : Math.round(hours);
  return `${rounded} h of work`;
}

export const hoursPerDay = (settings) => (settings?.hours_per_week > 0 ? settings.hours_per_week / 5 : 8);

export function monthlyIncome(settings) {
  if (settings.monthly_income > 0) return settings.monthly_income;
  if (settings.hourly_wage > 0 && settings.hours_per_week > 0) return Math.round((settings.hourly_wage * settings.hours_per_week * 52) / 12);
  return 0;
}

export function countdown(ms) {
  if (ms <= 0) return 'Ready';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const time = `${pad(Math.floor((s % 86400) / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  return d ? `${d}d ${time}` : time;
}

export function percent(value) {
  return `${Math.round(value)}%`;
}
