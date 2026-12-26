/** The bell: a list of things that need a person's attention, newest first. */
import { esc } from './web.mjs';
import { view, done } from './staff-kit.mjs';
import { empty, csrfField, when } from './staff-ui.mjs';

async function list(c) {
  const rows = await c.ctx.db.all('SELECT * FROM staff_notifications WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT 60', [c.p.id]);
  const unread = rows.filter(n => !n.read_at).length;
  const body = `<h2>Notifications</h2><p class="sub">Tasks, approvals and updates that involve you. <a href="/notifications/settings">Notification settings</a></p>
  ${unread ? `<form method="post" action="/notifications/read" class="bar-actions">${csrfField(c)}<button class="ghost sm" type="submit">Mark all as read</button></form>` : ''}
  ${rows.length ? `<div class="panel flush"><ul class="list">${rows.map(n => `<li><form method="post" action="/notifications/${n.id}/open">${csrfField(c)}<button class="row${n.read_at ? '' : ' unread'} linkbtn" type="submit"><span><span class="t">${esc(n.title)}</span><br><span class="m">${esc(n.body)}</span></span><span class="r">${when(n.created_at)}</span></button></form></li>`).join('')}</ul></div>`
    : empty('bell', 'You’re all caught up', 'New tasks and approval updates will show up here.')}`;
  return view('Notifications', null, body);
}

const readAll = async c => {
  await c.ctx.db.exec('UPDATE staff_notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', [c.ctx.now(), c.p.id]);
  return done('/notifications', 'All caught up.');
};
const open = async c => {
  const n = await c.ctx.db.one('SELECT id, link FROM staff_notifications WHERE id=? AND user_id=?', [Number(c.params.id), c.p.id]);
  if (n) await c.ctx.db.exec('UPDATE staff_notifications SET read_at=COALESCE(read_at,?) WHERE id=?', [c.ctx.now(), n.id]);
  return done(n?.link && n.link.startsWith('/') && !n.link.startsWith('//') ? n.link : '/notifications', '');
};

export const routes = [
  ['GET', '/notifications', {}, list],
  ['POST', '/notifications/read', {}, readAll],
  ['POST', '/notifications/:id/open', {}, open],
];
