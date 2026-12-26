/** Notification settings: push on this device, what to be told about, and muting. */
import { esc } from './web.mjs';
import { view, done, UserError } from './staff-kit.mjs';
import { csrfField } from './staff-ui.mjs';
import { publicKey } from './staff-delivery.mjs';

const PUSH = {
  important: ['Only mentions and announcements', 'When someone pings or replies to you, and when there’s an announcement.'],
  all: ['Everything', 'Also tasks, tickets, approvals and other updates.'],
  off: ['Muted', 'No push at all, and no DMs when someone pings you.'],
};
const path = '/notifications/settings';

async function page(c) {
  const row = await c.ctx.db.one('SELECT push, dm_chat FROM staff_notify_prefs WHERE user_id=?', [c.p.id]) ?? { push: 'important', dm_chat: 1 };
  return view('Notification settings', null, `<p><a href="/notifications">Back to notifications</a></p>
  <h2>Notification settings</h2><p class="sub">The bell always shows everything, whatever you pick here.</p>
  <div class="panel push" data-push="${esc(await publicKey(c.ctx))}"><h3>Push on this device</h3><p data-push-text>Your browser needs JavaScript for this.</p>
    <p class="hint" data-push-ios hidden>Open this page in Safari, tap Share, then Add to Home Screen. Open the staff portal from your Home Screen, log in and come back to this page.</p>
    <p><button class="btn sm" type="button" data-push-button hidden></button></p></div>
  <form class="stack panel" method="post" action="${path}">${csrfField(c)}
    <fieldset class="checks column"><legend>Notify me about</legend>${Object.entries(PUSH).map(([k, [name, what]]) => `<label><input type="radio" name="push" value="${k}"${row.push === k ? ' checked' : ''}><span>${esc(name)}<small>${esc(what)}</small></span></label>`).join('')}</fieldset>
    <fieldset class="checks column"><legend>Discord</legend><label><input type="checkbox" name="dm_chat" value="1"${row.dm_chat ? ' checked' : ''}><span>DM me when someone pings or replies to me<small>Only if push isn’t on for any of your devices, and once every 10 minutes for each chat. Announcements sent as a DM always arrive.</small></span></label></fieldset>
    <div><button class="btn sm" type="submit">Save</button></div></form>`, { script: '/push.js' });
}
async function save(c) {
  const push = String(c.form.get('push') ?? '');
  if (!Object.hasOwn(PUSH, push)) throw new UserError('Pick what you want to be notified about.');
  await c.ctx.db.exec('INSERT INTO staff_notify_prefs (user_id, push, dm_chat) VALUES (?,?,?) ON CONFLICT (user_id) DO UPDATE SET push=excluded.push, dm_chat=excluded.dm_chat', [c.p.id, push, c.form.get('dm_chat') === '1' ? 1 : 0]);
  return done(path, 'Saved.');
}
export const routes = [['GET', path, {}, page], ['POST', path, {}, save]];
