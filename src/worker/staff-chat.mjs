/** Chats in the staff portal: one for each team, one for each team's trials, and Training for all trials. */
import { esc, stamp, avatarUrl } from './web.mjs';
import { roomOf, canReadRoom, canTalk, canAnnounce } from './staff-permissions.mjs';
import { auditStmt } from './staff-data.mjs';
import { view, done, missing, text, intParam, UserError, PAGE_HEADERS } from './staff-kit.mjs';
import { when, csrfField } from './staff-ui.mjs';

const SHOWN = 150, MAX = 2000, BURST = 6, WINDOW = 10; // messages, characters, and messages per seconds for one person
const path = room => `/team/${room}/chat`;

/** Staff and Trials, for people who can open both. */
export function roomTabs(p, id, page) {
  const { team } = roomOf(id), both = team ? [[team, 'Staff'], [`${team}-trial`, 'Trials']].filter(([r]) => canReadRoom(p, r)) : [];
  return both.length < 2 ? '' : `<nav class="tabs" aria-label="Staff or trials">${both.map(([r, label]) => `<a href="/team/${r}/${page}"${r === id ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
}
export const activeId = (kind, id) => `${kind}-${roomOf(id).team ?? id}`;

const after = (c, id, last, limit) => c.ctx.db.all(`SELECT m.*, a.avatar FROM (SELECT * FROM staff_chat_messages WHERE room=? AND id>? ORDER BY id DESC LIMIT ?) m
  LEFT JOIN staff_activity a ON a.user_id=m.author_id ORDER BY m.id`, [id, last, limit]);
const face = m => m.avatar ?? avatarUrl(m.author_id);
const side = (p, m) => (m.author_id === p.id ? 'staff' : 'user'); // your own messages are on the right

async function page(c) {
  const { p } = c, id = c.params.room, room = roomOf(id), boss = canAnnounce(p, id), rows = await after(c, id, 0, SHOWN);
  const remove = m => (boss || m.author_id === p.id ? `<form method="post" action="${path(id)}/${m.id}/delete">${csrfField(c)}<button type="submit" aria-label="Delete this message">Delete</button></form>` : '');
  return view('Chat', activeId('chat', id), `${roomTabs(p, id, 'chat')}<h2>${esc(room.name)} chat</h2>
  <p class="sub">${!room.team ? 'Every trial, whatever their team, with the senior staff who help them.' : room.trial ? 'This team’s trials, and the staff who help them.' : 'For this team’s staff. Trials can’t see it.'}</p>
  <ol class="thread room" data-chat data-poll="${path(id)}/poll" data-image="" data-after="${rows.at(-1)?.id ?? 0}" aria-live="polite" tabindex="0" aria-label="Messages">${rows.map(m => `<li class="msg ${side(p, m)}"><div class="who"><b><img src="${esc(face(m))}" width="22" height="22" alt="">${esc(m.author_name)}</b><time>${when(m.created_at)}</time></div><div class="body">${esc(m.body)}</div>${remove(m)}</li>`).join('')}</ol>
  ${rows.length ? '' : '<p class="hint" data-chat-empty>No messages yet. Say hi!</p>'}
  ${canTalk(p, id) ? `<form class="stack wide" data-chat-form method="post" action="${path(id)}">${csrfField(c)}<label>Message<textarea name="body" maxlength="${MAX}" required></textarea></label><div><button class="btn sm" type="submit">Send</button></div></form>` : '<p class="hint">You can read this chat, but only the team can write in it.</p>'}`, { script: '/chat.js' });
}

async function poll(c) {
  const rows = await after(c, c.params.room, Math.max(0, parseInt(c.url.searchParams.get('after'), 10) || 0), SHOWN);
  return Response.json({ closed: false, messages: rows.map(m => ({ id: m.id, type: side(c.p, m), name: m.author_name, avatar: face(m), body: m.body, at: stamp(m.created_at), pics: [] })) }, { headers: PAGE_HEADERS });
}

async function send(c) {
  const { ctx, p } = c, id = c.params.room, now = ctx.now(), json = c.request.headers.get('x-chat') === '1'; // chat.js sends without leaving the page
  try {
    const body = text(c.form, 'body', 'A message', { max: MAX });
    const res = await ctx.db.exec(`INSERT INTO staff_chat_messages (room, author_id, author_name, body, created_at) SELECT ?,?,?,?,?
      WHERE (SELECT COUNT(*) FROM staff_chat_messages WHERE author_id=? AND created_at>?) < ?`, [id, p.id, p.name, body, now, p.id, now - WINDOW, BURST]);
    if (!res.rowsAffected) throw new UserError('You’re sending messages very fast. Wait a few seconds.');
    return json ? Response.json({ ok: true }, { headers: PAGE_HEADERS }) : done(path(id), 'Message sent.');
  } catch (e) {
    if (json && e instanceof UserError) return Response.json({ error: e.message }, { status: 400, headers: PAGE_HEADERS });
    throw e;
  }
}

/** Your own message, or anyone's if you run the room. */
async function remove(c) {
  const { ctx, p } = c, room = c.params.room, id = intParam(c.params.id);
  const m = id && await ctx.db.one('DELETE FROM staff_chat_messages WHERE id=? AND room=? AND (author_id=? OR ?) RETURNING author_id', [id, room, p.id, canAnnounce(p, room) ? 1 : 0]);
  if (!m) return missing();
  if (m.author_id !== p.id) await ctx.db.batch([auditStmt(p, 'chat.delete', 'chat', id, null, { room, author: m.author_id }, ctx.now())]);
  return done(path(room), 'Message deleted.');
}

const read = { can: (p, { room }) => canReadRoom(p, room) }, talk = { can: (p, { room }) => canTalk(p, room) };
export const routes = [
  ['GET', '/team/:room/chat', read, page],
  ['GET', '/team/:room/chat/poll', read, poll],
  ['POST', '/team/:room/chat', talk, send],
  ['POST', '/team/:room/chat/:id/delete', read, remove],
];
