/** Small helpers every dashboard feature uses: responses, form reading, validation. */
import { cookie, redirect } from './auth.mjs';
import { UserError } from './util.mjs';

export const PAGE_HEADERS = {
  'x-robots-tag': 'noindex, nofollow, noarchive', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'strict-transport-security': 'max-age=31536000',
};
export const FLASH = '__Host-staff_flash';
export { UserError };

/** Redirect after an action, with a message that shows once. */
export const done = (path, message, kind = 'ok') => redirect(path, [cookie(FLASH, encodeURIComponent(JSON.stringify({ t: kind, m: message })), 30)]);
/** A page for the layout to wrap. */
export const view = (title, active, body, extra = {}) => ({ view: true, title, active, body, ...extra });
export const forbidden = () => view('No access', null, `<div class="empty"><h3>You can’t open this page.</h3><p>Your role doesn’t include it. If you think it should, ask a department head.</p></div>`, { status: 403 });
export const missing = () => view('Not found', null, `<div class="empty"><h3>Nothing here.</h3><p>This page or record doesn’t exist.</p><a class="btn sm" href="/">Back to your tasks</a></div>`, { status: 404 });

export function text(form, key, label, { max = 2000, min = 1, optional = false } = {}) {
  const value = String(form.get(key) ?? '').replace(/\r\n?/g, '\n').trim();
  if (!value && optional) return '';
  if (value.length < min) throw new UserError(`${label} is required.`);
  if (value.length > max) throw new UserError(`${label} must be ${max} characters or fewer.`);
  return value;
}
export function date(form, key, label, { optional = false } = {}) {
  const v = String(form.get(key) ?? '').trim();
  if (!v && optional) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new UserError(`${label} must be a real date.`);
  return v;
}
export const dateToTs = d => Math.floor(Date.parse(`${d}T23:59:59Z`) / 1000);
export function url(form, key, label, { optional = false, pattern } = {}) {
  const v = String(form.get(key) ?? '').trim();
  if (!v && optional) return '';
  let u;
  try { u = new URL(v); } catch { throw new UserError(`${label} must be a full link starting with https://.`); }
  if (u.protocol !== 'https:') throw new UserError(`${label} must be a full link starting with https://.`);
  if (pattern && !pattern.test(u.href)) throw new UserError(`${label} must be a valid link of the right kind.`);
  return u.href;
}
export const intParam = v => (/^\d{1,12}$/.test(v ?? '') ? Number(v) : null);
export const DISCORD_ID = /^\d{17,20}$/;
export const THREAD_URL = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/\d{17,20}\/\d{17,20}(?:\/\d{17,20})?\/?$/;
