// Small input validation helpers. Every handler validates its body with these before touching
// the database; a failed check throws an HttpError that the server turns into a 400 response.

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const bad = (message) => new HttpError(400, message);

const MAX_CENTS = 100_000_000_000; // one billion dollars: far above any personal amount

export function cents(value, field, { min = 0, required = true, allowNegative = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${field} is required`);
    return null;
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw bad(`${field} must be a whole number of cents`);
  if (Math.abs(n) > MAX_CENTS) throw bad(`${field} is too large`);
  if (!allowNegative && n < min) throw bad(`${field} must be at least ${min}`);
  return n;
}

export function number(value, field, { min, max, required = false, integer = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${field} is required`);
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) throw bad(`${field} must be a number`);
  if (integer && !Number.isInteger(n)) throw bad(`${field} must be a whole number`);
  if (min !== undefined && n < min) throw bad(`${field} must be at least ${min}`);
  if (max !== undefined && n > max) throw bad(`${field} must be at most ${max}`);
  return n;
}

export function text(value, field, { max = 200, required = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw bad(`${field} must be text`);
  const trimmed = value.trim();
  if (required && !trimmed) throw bad(`${field} is required`);
  if (trimmed.length > max) throw bad(`${field} must be at most ${max} characters`);
  return trimmed;
}

export function oneOf(value, field, allowed) {
  if (!allowed.includes(value)) throw bad(`${field} must be one of: ${allowed.join(', ')}`);
  return value;
}

export function date(value, field, { required = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${field} is required`);
    return null;
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw bad(`${field} must be a date like 2026-12-31`);
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw bad(`${field} is not a real date`);
  }
  return value;
}

export function month(value) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw bad('month must look like 2026-12');
  }
  return value;
}

export function id(value, field = 'id') {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw bad(`${field} must be a positive whole number`);
  return n;
}

export function url(value, field) {
  const s = text(value, field, { max: 1000 });
  if (!s) return '';
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw bad(`${field} must be a full link starting with https://`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw bad(`${field} must start with http:// or https://`);
  }
  return parsed.toString();
}
