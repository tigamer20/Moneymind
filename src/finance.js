// Pure money and date helpers shared by the API. Nothing here touches the database, which keeps
// the arithmetic easy to test. Amounts are integer cents; dates are YYYY-MM-DD strings.

const pad = (n) => String(n).padStart(2, '0');

export const isoDate = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

// Today's date on the server. The browser sends its own local date where it matters, because
// Render runs on UTC and a Canadian evening is already tomorrow there.
export function todayISO(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const parse = (iso) => new Date(`${iso}T00:00:00Z`);
const daysInMonth = (year, monthIndex) => new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

// First day of the month and first day of the following month, for `date >= start AND date < end`.
export function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
  return { start: `${month}-01`, end: `${next}-01` };
}

// The next date (today included) on which a card with this due day of the month is due. A due
// day of 31 falls on the last day of shorter months.
export function nextDueDate(dueDay, today) {
  if (!dueDay) return null;
  const t = parse(today);
  let y = t.getUTCFullYear();
  let m = t.getUTCMonth();
  let day = Math.min(dueDay, daysInMonth(y, m));
  if (day < t.getUTCDate()) {
    m += 1;
    if (m === 12) { m = 0; y += 1; }
    day = Math.min(dueDay, daysInMonth(y, m));
  }
  return isoDate(new Date(Date.UTC(y, m, day)));
}

export function daysBetween(fromIso, toIso) {
  return Math.round((parse(toIso) - parse(fromIso)) / 86_400_000);
}

// Whole months left before a goal date, counting a partly-used month as a full one. At least 1
// while the date is in the future, 0 once it has passed.
export function monthsUntil(today, goalDate) {
  const days = daysBetween(today, goalDate);
  if (days < 0) return 0;
  return Math.max(1, Math.ceil(days / 30.4375));
}

// Interest for one month at an annual percentage rate, rounded to the cent.
export const monthlyInterest = (amount, annualRate) => Math.round((amount * (annualRate || 0)) / 100 / 12);

// Adds the figures the dashboard shows for each kind of account. `balance` is already computed.
export function decorateAccount(account, today) {
  const a = { ...account, archived: Boolean(account.archived) };
  if (a.kind === 'credit') {
    const owed = Math.max(0, -a.balance);
    a.owed = owed;
    a.available_credit = a.credit_limit ? a.credit_limit - owed : null;
    a.utilization = a.credit_limit ? Math.round((owed / a.credit_limit) * 1000) / 10 : null;
    a.next_due_date = nextDueDate(a.due_day, today);
    a.days_until_due = a.next_due_date ? daysBetween(today, a.next_due_date) : null;
    a.monthly_interest_estimate = a.apr ? monthlyInterest(owed, a.apr) : 0;
  }
  if (a.kind === 'savings') {
    a.monthly_interest_estimate = a.interest_rate ? monthlyInterest(Math.max(0, a.balance), a.interest_rate) : 0;
    if (a.goal_amount) {
      const remaining = Math.max(0, a.goal_amount - a.balance);
      a.goal_remaining = remaining;
      a.goal_progress = Math.min(100, Math.round((Math.max(0, a.balance) / a.goal_amount) * 1000) / 10);
      if (a.goal_date) {
        const months = monthsUntil(today, a.goal_date);
        a.goal_months_left = months;
        a.goal_overdue = months === 0 && remaining > 0;
        a.goal_monthly_needed = months === 0 ? remaining : Math.ceil(remaining / months);
      } else {
        a.goal_months_left = null;
        a.goal_overdue = false;
        a.goal_monthly_needed = null;
      }
    }
  }
  return a;
}

// Totals across accounts for the dashboard. Archived accounts still count: the money is real.
export function netWorth(accounts) {
  let assets = 0;
  let debts = 0;
  let cash = 0;
  let savings = 0;
  for (const a of accounts) {
    if (a.balance >= 0) assets += a.balance;
    else debts += -a.balance;
    if (a.kind === 'checking' || a.kind === 'cash') cash += a.balance;
    if (a.kind === 'savings') savings += a.balance;
  }
  return { net_worth: assets - debts, assets, debts, cash, savings };
}

// Hours of work needed to earn `amount` cents at `hourlyWage` cents an hour, or null without a wage.
export function workHours(amount, hourlyWage) {
  if (!hourlyWage || hourlyWage <= 0) return null;
  return Math.round((amount / hourlyWage) * 100) / 100;
}

// Monthly income as entered, or else estimated from wage x hours per week x 52 weeks / 12 months.
export function effectiveMonthlyIncome({ monthly_income, hourly_wage, hours_per_week }) {
  if (monthly_income > 0) return monthly_income;
  if (hourly_wage > 0 && hours_per_week > 0) return Math.round((hourly_wage * hours_per_week * 52) / 12);
  return 0;
}
