// Forms used from several pages: accounts, transactions, the buy timer and its "buy" step.

import { get, post, put, del } from './api.js';
import { formDialog, confirmDialog, toast } from './ui.js';
import { today } from './format.js';

export const state = { settings: null };

export const KIND_LABELS = { checking: 'Chequing', savings: 'Savings', credit: 'Credit card', cash: 'Cash' };

export const EXPENSE_CATEGORIES = [
  'Groceries', 'Rent', 'Restaurants', 'Transport', 'Gas', 'Bills', 'Phone & internet', 'Shopping',
  'Entertainment', 'Health', 'Subscriptions', 'Gifts', 'Travel', 'Education', 'Personal care', 'Other',
];
export const INCOME_CATEGORIES = ['Salary', 'Bonus', 'Gift', 'Refund', 'Interest', 'Other'];

export async function loadAccounts() {
  const { accounts } = await get(`/api/accounts?today=${today()}`);
  return accounts;
}

const accountOptions = (accounts, { blank } = {}) => [
  ...(blank ? [{ value: '', label: blank }] : []),
  ...accounts.filter((a) => !a.archived).map((a) => ({ value: a.id, label: `${a.name} (${KIND_LABELS[a.kind]})` })),
];

export async function accountForm(account) {
  const isNew = !account;
  const a = account || { kind: 'checking', opening_balance: 0 };
  const isCredit = (v) => v.kind === 'credit';
  const isSavings = (v) => v.kind === 'savings';
  return formDialog({
    title: isNew ? 'Add an account' : `Edit ${a.name}`,
    fields: [
      { name: 'name', label: 'Name', value: a.name, required: true, placeholder: 'e.g. Everyday chequing', maxlength: 80 },
      { name: 'kind', label: 'Type', type: 'select', value: a.kind, options: Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label })) },
      {
        name: 'opening_balance', label: 'Balance today', type: 'money',
        // A credit card balance is stored as a negative number; the form shows the amount owed.
        value: a.kind === 'credit' ? -a.opening_balance : a.opening_balance,
        labelFor: (v) => (isCredit(v) ? (isNew ? 'Amount owed today' : 'Amount owed when added') : (isNew ? 'Balance today' : 'Opening balance')),
        hint: isNew ? 'What the account holds right now. Transactions you add later change it.' : 'The balance when you added the account. Changing it shifts the current balance.',
      },
      { name: 'credit_limit', label: 'Credit limit', type: 'money', value: a.credit_limit ?? undefined, show: isCredit },
      { name: 'apr', label: 'Interest rate (APR)', type: 'number', value: a.apr, suffix: '%', min: 0, max: 100, show: isCredit, placeholder: '20.99' },
      { name: 'due_day', label: 'Payment due day of the month', type: 'number', value: a.due_day, min: 1, max: 31, step: 1, show: isCredit, placeholder: '15' },
      { name: 'interest_rate', label: 'Interest rate', type: 'number', value: a.interest_rate, suffix: '%', min: 0, max: 100, show: isSavings, placeholder: '3.5' },
      { name: 'goal_amount', label: 'Savings goal', type: 'money', value: a.goal_amount ?? undefined, show: isSavings, hint: 'Optional. Leave empty for no goal.' },
      { name: 'goal_date', label: 'Reach the goal by', type: 'date', value: a.goal_date || '', show: isSavings },
      ...(isNew ? [] : [{ name: 'archived', label: 'Archived (hidden from lists, still counted in net worth)', type: 'checkbox', value: a.archived }]),
    ],
    submit: isNew ? 'Add account' : 'Save',
    extra: isNew ? [] : [{
      label: 'Delete', danger: true,
      onClick: async () => {
        const ok = await confirmDialog(`Delete ${a.name} and ALL its transactions? This cannot be undone. Tip: archive it instead to keep the history.`,
          { title: 'Delete account', ok: 'Delete forever', danger: true });
        if (!ok) return false;
        await del(`/api/accounts/${a.id}`);
        toast('Account deleted');
        return 'deleted';
      },
    }],
    onSubmit: async (v) => {
      const body = { ...v, opening_balance: v.kind === 'credit' ? -(v.opening_balance || 0) : (v.opening_balance || 0) };
      const saved = isNew ? await post('/api/accounts', body) : await put(`/api/accounts/${a.id}`, body);
      toast(isNew ? 'Account added' : 'Account saved');
      return saved;
    },
  });
}

// Income, expense or transfer. A credit card payment is a transfer from chequing to the card.
export async function transactionForm(transaction, preset = {}) {
  const accounts = await loadAccounts();
  if (!accounts.filter((a) => !a.archived).length) {
    toast('Add an account first', 'error');
    return null;
  }
  const isNew = !transaction;
  const t = transaction || { kind: 'expense', date: today(), ...preset };
  const firstNonCredit = accounts.find((a) => !a.archived && a.kind !== 'credit') || accounts[0];
  const transfer = (v) => v.kind === 'transfer';
  return formDialog({
    title: isNew ? (preset.title || 'New transaction') : 'Edit transaction',
    intro: preset.intro,
    fields: [
      {
        name: 'kind', label: 'Type', type: 'select', value: t.kind,
        options: [{ value: 'expense', label: 'Expense (money out)' }, { value: 'income', label: 'Income (money in)' }, { value: 'transfer', label: 'Transfer / card payment' }],
      },
      { name: 'amount', label: 'Amount', type: 'money', value: t.amount, required: true, placeholder: '0.00' },
      {
        name: 'account_id', label: 'Account', type: 'select', value: t.account_id ?? firstNonCredit?.id,
        options: accountOptions(accounts), labelFor: (v) => (transfer(v) ? 'From account' : 'Account'),
      },
      {
        name: 'to_account_id', label: 'To account', type: 'select', value: t.to_account_id ?? '',
        options: accountOptions(accounts, { blank: 'Choose...' }), show: transfer,
        hint: 'To pay a credit card, transfer from your chequing account to the card.',
      },
      { name: 'category', label: 'Category', value: t.category || '', show: (v) => !transfer(v), suggestions: [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES], maxlength: 50, placeholder: 'e.g. Groceries' },
      { name: 'date', label: 'Date', type: 'date', value: t.date, required: true },
      { name: 'note', label: 'Note', value: t.note || '', placeholder: 'Optional', maxlength: 500 },
    ],
    submit: isNew ? 'Add' : 'Save',
    extra: isNew ? [] : [{
      label: 'Delete', danger: true,
      onClick: async () => {
        if (!(await confirmDialog('Delete this transaction?', { ok: 'Delete', danger: true }))) return false;
        await del(`/api/transactions/${t.id}`);
        toast('Transaction deleted');
        return 'deleted';
      },
    }],
    onSubmit: async (v) => {
      const saved = isNew ? await post('/api/transactions', v) : await put(`/api/transactions/${t.id}`, v);
      toast(isNew ? 'Transaction added' : 'Transaction saved');
      return saved;
    },
  });
}

export async function payCardForm() {
  const accounts = await loadAccounts();
  const card = accounts.find((a) => a.kind === 'credit' && !a.archived);
  if (!card) {
    toast('Add a credit card account first', 'error');
    return null;
  }
  return transactionForm(null, {
    kind: 'transfer', to_account_id: card.id, amount: card.owed || undefined,
    title: 'Pay a credit card', intro: 'A card payment moves money from your chequing account to the card, so it is a transfer, not an expense.',
  });
}

export function wishForm(item) {
  const isNew = !item;
  const w = item || {};
  return formDialog({
    title: isNew ? 'Add to the buy timer' : `Edit ${w.name}`,
    intro: isNew ? 'Want something? Put it here and wait before buying. If you still want it when the timer ends, buy it guilt-free.' : null,
    fields: [
      { name: 'name', label: 'What do you want?', value: w.name, required: true, maxlength: 120, placeholder: 'e.g. Wireless headphones' },
      { name: 'price', label: 'Price', type: 'money', value: w.price, required: true },
      ...(isNew ? [{ name: 'wait_hours', label: 'Wait', type: 'number', value: state.settings?.buy_timer_hours ?? 48, min: 0, max: 8760, suffix: 'hours', hint: 'Change the default in Settings.' }] : []),
      { name: 'url', label: 'Link', type: 'url', value: w.url || '', placeholder: 'https://... (optional)' },
      { name: 'note', label: 'Why do you want it?', type: 'textarea', value: w.note || '', placeholder: 'Optional' },
    ],
    submit: isNew ? 'Start the timer' : 'Save',
    onSubmit: async (v) => {
      const saved = isNew ? await post('/api/wishlist', v) : await put(`/api/wishlist/${w.id}`, v);
      toast(isNew ? 'Timer started' : 'Saved');
      return saved;
    },
  });
}

export async function buyForm(item) {
  const accounts = await loadAccounts();
  if (!accounts.filter((a) => !a.archived).length) {
    toast('Add an account first', 'error');
    return null;
  }
  const early = !item.ready;
  return formDialog({
    title: early ? `Buy ${item.name} early?` : `Buy ${item.name}`,
    intro: early
      ? 'The timer is still running. Buying now skips the cooling-off period you set for yourself. Are you sure you still need it?'
      : 'This records the purchase as an expense.',
    danger: early,
    fields: [
      { name: 'amount', label: 'Price paid', type: 'money', value: item.price, required: true },
      { name: 'account_id', label: 'Paid with', type: 'select', value: (accounts.find((a) => a.kind === 'credit' && !a.archived) || accounts[0]).id, options: accountOptions(accounts) },
      { name: 'category', label: 'Category', value: 'Shopping', suggestions: EXPENSE_CATEGORIES, maxlength: 50 },
      { name: 'date', label: 'Date', type: 'date', value: today(), required: true },
    ],
    submit: early ? 'Buy now anyway' : 'Record purchase',
    onSubmit: async (v) => {
      const result = await post(`/api/wishlist/${item.id}/buy`, { ...v, force: early });
      toast(`${item.name} bought`);
      return result;
    },
  });
}

export async function skipItem(item) {
  const ok = await confirmDialog(`Skip ${item.name}? Its price counts as money saved.`, { title: 'Skip this purchase', ok: 'Skip it' });
  if (!ok) return null;
  const result = await post(`/api/wishlist/${item.id}/skip`);
  toast('Nice! Money saved.');
  return result;
}
