// Shared UI pieces: toasts, confirmation dialogs, form dialogs, progress bars, empty states.

import { h, icon } from './dom.js';
import { parseMoney, centsToInput } from './format.js';

export function toast(message, kind = 'ok') {
  let box = document.querySelector('.toasts');
  if (!box) {
    box = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(box);
  }
  const item = h('div', { class: `toast toast-${kind}` }, icon(kind === 'error' ? 'x' : 'check'), h('span', { text: message }));
  box.append(item);
  setTimeout(() => item.classList.add('toast-out'), 3200);
  setTimeout(() => item.remove(), 3700);
}

function openDialog(dialog) {
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
}

export function confirmDialog(message, { title = 'Are you sure?', ok = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    let answer = false;
    const dialog = h('dialog', { class: 'dialog dialog-small' },
      h('div', { class: 'dialog-head' }, h('h2', { text: title })),
      h('p', { class: 'dialog-text', text: message }),
      h('div', { class: 'dialog-actions' },
        h('button', { type: 'button', class: 'btn btn-ghost', text: 'Cancel', onclick: () => dialog.close() }),
        h('button', {
          type: 'button',
          class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
          text: ok,
          onclick: () => { answer = true; dialog.close(); },
        })));
    dialog.addEventListener('close', () => resolve(answer));
    openDialog(dialog);
  });
}

let fieldCounter = 0;

function buildField(field) {
  const id = `f${++fieldCounter}`;
  let input;
  const common = { id, name: field.name, required: field.required, placeholder: field.placeholder, autocomplete: 'off' };
  switch (field.type) {
    case 'select':
      input = h('select', common, (field.options || []).map((o) =>
        h('option', { value: String(o.value), selected: String(o.value) === String(field.value ?? ''), text: o.label })));
      break;
    case 'textarea':
      input = h('textarea', { ...common, rows: 2, value: field.value ?? '' });
      break;
    case 'checkbox':
      input = h('input', { ...common, type: 'checkbox', checked: Boolean(field.value) });
      break;
    case 'money':
      input = h('input', { ...common, type: 'text', inputmode: 'decimal', value: field.value === undefined ? '' : centsToInput(field.value) });
      break;
    case 'number':
      input = h('input', { ...common, type: 'number', step: field.step || 'any', min: field.min, max: field.max, inputmode: 'decimal', value: field.value ?? '' });
      break;
    default:
      input = h('input', { ...common, type: field.type || 'text', value: field.value ?? '', maxlength: field.maxlength });
  }
  let datalist = null;
  if (field.suggestions) {
    datalist = h('datalist', { id: `${id}-list` }, field.suggestions.map((s) => h('option', { value: s })));
    input.setAttribute('list', `${id}-list`);
  }
  const prefix = field.type === 'money' ? h('span', { class: 'input-prefix', text: '$' }) : null;
  const suffix = field.suffix ? h('span', { class: 'input-suffix', text: field.suffix }) : null;
  const control = prefix || suffix ? h('div', { class: 'input-group' }, prefix, input, suffix) : input;
  const row = field.type === 'checkbox'
    ? h('label', { class: 'field field-check', for: id }, input, h('span', { text: field.label }))
    : h('div', { class: 'field' }, h('label', { for: id, text: field.label }), control, datalist,
      field.hint ? h('small', { class: 'hint', text: field.hint }) : null);
  return { field, input, row };
}

function readValue({ field, input }) {
  if (field.type === 'checkbox') return input.checked;
  if (field.type === 'money') {
    const cents = parseMoney(input.value);
    if (Number.isNaN(cents)) throw new Error(`${field.label}: enter an amount like 12.50`);
    return cents;
  }
  if (field.type === 'number') return input.value === '' ? null : Number(input.value);
  return input.value;
}

// Opens a form in a modal. `onSubmit(values)` may throw to show an error and keep it open.
// Fields can have `show(rawValues)` to appear only when relevant.
export function formDialog({ title, intro, fields, submit = 'Save', onSubmit, extra = [], danger }) {
  return new Promise((resolve) => {
    let result = null;
    const built = fields.map(buildField);
    const error = h('p', { class: 'form-error', role: 'alert' });
    const submitButton = h('button', { type: 'submit', class: 'btn btn-primary', text: submit });

    const raw = () => Object.fromEntries(built.map((b) => [b.field.name, b.field.type === 'checkbox' ? b.input.checked : b.input.value]));
    const refresh = () => {
      const values = raw();
      for (const b of built) {
        const visible = !b.field.show || b.field.show(values);
        b.row.hidden = !visible;
        b.input.disabled = !visible;
        if (b.field.label && typeof b.field.labelFor === 'function') {
          b.row.querySelector('label').textContent = b.field.labelFor(values);
        }
      }
    };

    const form = h('form', { class: 'form', novalidate: true },
      intro ? h('p', { class: 'dialog-text', text: intro }) : null,
      built.map((b) => b.row),
      error,
      h('div', { class: 'dialog-actions' },
        extra.map((x) => h('button', {
          type: 'button',
          class: `btn ${x.danger ? 'btn-danger-ghost' : 'btn-ghost'} btn-left`,
          text: x.label,
          onclick: async () => {
            try {
              const close = await x.onClick(raw());
              if (close) { result = close; dialog.close(); }
            } catch (err) {
              error.textContent = err.message;
            }
          },
        })),
        h('button', { type: 'button', class: 'btn btn-ghost', text: 'Cancel', onclick: () => dialog.close() }),
        submitButton));

    form.addEventListener('input', refresh);
    form.addEventListener('change', refresh);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      error.textContent = '';
      try {
        const values = {};
        for (const b of built) {
          if (b.row.hidden) continue;
          values[b.field.name] = readValue(b);
          if (b.field.required && (values[b.field.name] === null || values[b.field.name] === '')) {
            throw new Error(`${b.field.label} is required`);
          }
        }
        submitButton.disabled = true;
        result = (await onSubmit(values)) ?? true;
        dialog.close();
      } catch (err) {
        error.textContent = err.message;
      } finally {
        submitButton.disabled = false;
      }
    });

    const dialog = h('dialog', { class: `dialog${danger ? ' dialog-danger' : ''}` },
      h('div', { class: 'dialog-head' },
        h('h2', { text: title }),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('x'))),
      form);
    dialog.addEventListener('close', () => resolve(result));
    refresh();
    openDialog(dialog);
    const first = built.find((b) => !b.row.hidden && b.field.type !== 'select');
    if (first) first.input.focus();
  });
}

// A horizontal bar; tone is chosen from the percentage unless given.
export function progress(percentValue, { tone, label } = {}) {
  const p = Math.max(0, Math.min(100, percentValue || 0));
  const t = tone || (percentValue > 100 ? 'bad' : percentValue >= 85 ? 'warn' : 'good');
  return h('div', { class: `bar bar-${t}`, role: 'progressbar', 'aria-valuenow': Math.round(p), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': label },
    h('div', { class: 'bar-fill', style: { width: `${p}%` } }));
}

export function card(title, { action, className = '' } = {}, ...children) {
  return h('section', { class: `card ${className}` },
    title ? h('div', { class: 'card-head' }, h('h2', { text: title }), action || null) : null,
    children);
}

export function empty(text, button) {
  return h('div', { class: 'empty' }, h('p', { text }), button || null);
}

export function amountClass(cents) {
  return cents < 0 ? 'amount negative' : 'amount';
}

// The colored circle with an initial that stands in for a category icon.
export function avatar(label, iconName) {
  const name = label || '?';
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)) % 360;
  return h('span', { class: `avatar hue-${hash % 8}` }, iconName ? icon(iconName) : name.trim().charAt(0).toUpperCase() || '?');
}
