/** Chats in the staff portal: one for each team, one for each team's trials, and Training for all trials. With pings, replies, reactions and GIFs. */
import { esc, avatarUrl } from './web.mjs';
import { roomOf, canReadRoom, canTalk, canAnnounce } from './staff-permissions.mjs';
import { auditStmt, notifyStmt, directory } from './staff-data.mjs';
import { view, done, missing, text, intParam, UserError, PAGE_HEADERS } from './staff-kit.mjs';
import { when, csrfField, icon } from './staff-ui.mjs';
import { takeGif } from './staff-gifs.mjs';
import { look, nameColor, typed, plain, withPictures, onlyEmojis, canReact, reactionHtml } from './staff-emoji.mjs';
import { stillIn, deliverNow } from './staff-delivery.mjs';

const SHOWN = 150, MAX = 2000, BURST = 6, WINDOW = 10; // messages, characters, and messages per seconds for one person
const PINGS = 5, DM_EVERY = 600;                       // people one message can ping, and seconds between two DMs about the same chat
const TOGETHER = 420, KINDS = 20;                       // seconds in which one person's messages are shown as one block, and different reactions on a message
const QUICK = ['👍', '❤️', '😂'];
const path = room => `/team/${room}/chat`;

/** Staff and Trials, for people who can open both. */
export function roomTabs(p, id, page) {
  const { team } = roomOf(id), both = team ? [[team, 'Staff'], [`${team}-trial`, 'Trials']].filter(([r]) => canReadRoom(p, r)) : [];
  return both.length < 2 ? '' : `<nav class="tabs" aria-label="Staff or trials">${both.map(([r, label]) => `<a href="/team/${r}/${page}"${r === id ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;
}
export const activeId = (kind, id) => `${kind}-${roomOf(id).team ?? id}`;

// --- Pings ---------------------------------------------------------------------------------------------------------
/** Splits a message into text and @names. `people` is [[id, name], …]; the longest name that fits wins, so “@Ann” isn't found in “@Anna”. */
export function splitMentions(body, people) {
  const sorted = people.filter(([, name]) => name).sort((a, b) => b[1].length - a[1].length), parts = [];
  let from = 0;
  for (let i = body.indexOf('@'); i >= 0; i = body.indexOf('@', i + 1)) {
    if (i < from) continue;
    const fits = name => body.slice(i + 1, i + 1 + name.length).toLowerCase() === name.toLowerCase() && !/^[\p{L}\p{N}_]/u.test(body.slice(i + 1 + name.length));
    const hit = sorted.find(([, name]) => fits(name));
    if (!hit) continue;
    parts.push({ text: body.slice(from, i) }, { text: body.slice(i, i + 1 + hit[1].length), ids: sorted.filter(([, n]) => n.toLowerCase() === hit[1].toLowerCase()).map(([id]) => id) });
    from = i + 1 + hit[1].length;
  }
  return [...parts, { text: body.slice(from) }];
}
/** Everyone who can be pinged here: the room's people, and anyone who wrote in it lately (a founder, for example). */
async function people(ctx, id) {
  const [team, wrote] = await Promise.all([directory(ctx, `room:${id}`),
    ctx.db.all('SELECT DISTINCT author_id, author_name FROM (SELECT author_id, author_name FROM staff_chat_messages WHERE room=? ORDER BY id DESC LIMIT ?)', [id, SHOWN])]);
  const all = new Map(wrote.map(w => [w.author_id, w.author_name]));
  for (const u of team) all.set(u.user_id, u.name);
  return [...all].map(([id, name]) => [id, String(name).trim()]);
}

// --- Showing messages ----------------------------------------------------------------------------------------------
async function load(c, id) {
  const { ctx } = c;
  const version = (await ctx.db.one('SELECT version FROM staff_chat_rooms WHERE room=?', [id]))?.version ?? 0; // read first: a message that arrives in between is simply shown again
  const [rows, reactions] = await Promise.all([
    ctx.db.all(`SELECT m.*, a.avatar, q.author_name quote_name, COALESCE(NULLIF(q.body,''),'GIF') quote_body, q.color quote_color, q.author_id quote_id, b.avatar quote_avatar FROM (SELECT * FROM staff_chat_messages WHERE room=? ORDER BY id DESC LIMIT ?) m
      LEFT JOIN staff_activity a ON a.user_id=m.author_id LEFT JOIN staff_chat_messages q ON q.id=m.reply_to LEFT JOIN staff_activity b ON b.user_id=q.author_id ORDER BY m.id`, [id, SHOWN]),
    ctx.db.all(`SELECT * FROM staff_chat_reactions WHERE message_id IN (SELECT id FROM staff_chat_messages WHERE room=? ORDER BY id DESC LIMIT ?) ORDER BY rowid`, [id, SHOWN]),
    // Seen here, so the bell doesn't keep it and the DevLounge bot doesn't DM about it.
    ctx.db.exec("UPDATE staff_notifications SET read_at=? WHERE user_id=? AND read_at IS NULL AND kind IN ('chat','chat-dm') AND link LIKE ?", [ctx.now(), c.p.id, `${path(id)}#%`]),
  ]);
  const of = new Map();
  for (const r of reactions) { const m = of.get(r.message_id) ?? of.set(r.message_id, new Map()).get(r.message_id); (m.get(r.emoji) ?? m.set(r.emoji, []).get(r.emoji)).push(r); }
  const boss = canAnnounce(c.p, id), talk = canTalk(c.p, id);
  return { version, html: rows.map((m, i) => message(c, id, m, rows[i - 1], of.get(m.id), boss, talk)).join('') };
}
const short = (s, n) => { const all = [...s.replace(/\s+/g, ' ')]; return all.length > n ? `${all.slice(0, n - 1).join('')}…` : all.join(''); };
const link = html => html.replace(/https?:\/\/[^\s<]+[^\s<.,:;!?)\]'"]/g, u => (/&(lt|gt|quot|#39);/.test(u) ? u : `<a href="${u}" target="_blank" rel="noopener noreferrer nofollow">${u}</a>`));
const color = value => (/^#[0-9a-f]{6}$/.test(value ?? '') ? ` data-color="${value}"` : ''); // room.js applies it: the page allows no inline styles
const time = ts => `<time datetime="${new Date(ts * 1000).toISOString()}">${when(ts)}</time>`;
function message(c, id, m, before, reactions, boss, talk) {
  const { p } = c, pinged = JSON.parse(m.mentions), name = esc(m.author_name);
  const more = !m.reply_to && before?.author_id === m.author_id && m.created_at - before.created_at < TOGETHER;
  const body = splitMentions(m.body, pinged).map(s => (s.ids ? `<span class="mention${s.ids.includes(p.id) ? ' me' : ''}">${esc(s.text)}</span>` : withPictures(link(esc(s.text))))).join('');
  const quote = !m.reply_to ? '' : m.quote_name ? `<a class="re" href="#m${m.reply_to}"><img src="${esc(m.quote_avatar ?? avatarUrl(m.quote_id))}" width="16" height="16" alt=""><b${color(m.quote_color)}>@${esc(m.quote_name)}</b> <span>${esc(short(plain(m.quote_body), 120))}</span></a>` : '<p class="re"><span>The original message was deleted.</span></p>';
  const chips = [...(reactions ?? [])].map(([emoji, who]) => {
    const on = who.some(r => r.user_id === p.id), names = esc(who.map(r => r.user_name).join(', '));
    return `<button type="button" class="chip" data-react="${esc(emoji)}" aria-pressed="${on}" title="${names}" aria-label="${esc(plain(emoji))} ${who.length}: ${names}"${talk ? '' : ' disabled'}>${reactionHtml(emoji)}<span>${who.length}</span></button>`;
  }).join('');
  const tools = `${talk ? `${QUICK.map(e => `<button type="button" data-react="${e}" aria-label="React with ${e}" class="quick">${e}</button>`).join('')}<button type="button" data-pick title="Add reaction" aria-label="Add reaction">${icon('smile')}</button><button type="button" data-reply title="Reply" aria-label="Reply">${icon('reply')}</button>` : ''}${boss || m.author_id === p.id ? `<form method="post" action="${path(id)}/${m.id}/delete">${csrfField(c)}<button type="submit" title="Delete" aria-label="Delete this message">${icon('trash')}</button></form>` : ''}`;
  return `<li class="m${more ? ' more' : ''}${pinged.some(([u]) => u === p.id) ? ' pinged' : ''}" id="m${m.id}" data-id="${m.id}" data-name="${name}">${quote}${more ? time(m.created_at)
    : `<img class="pfp" src="${esc(m.avatar ?? avatarUrl(m.author_id))}" width="40" height="40" alt=""><div class="head"><b${color(m.color)}>${name}</b> ${time(m.created_at)}</div>`}${body ? `<div class="body${onlyEmojis(m.body) ? ' big' : ''}">${body}</div>` : ''}${m.gif ? `<img class="gif" src="${esc(m.gif)}" alt="GIF from ${name}">` : ''}${chips ? `<div class="chips">${chips}</div>` : ''}${tools ? `<div class="tools">${tools}</div>` : ''}</li>`;
}

async function page(c) {
  const { p } = c, id = c.params.room, room = roomOf(id), talk = canTalk(p, id);
  const [{ version, html }, names] = await Promise.all([load(c, id), talk ? people(c.ctx, id) : []]);
  return view('Chat', activeId('chat', id), `${roomTabs(p, id, 'chat')}<h2>${esc(room.name)} chat</h2>
  <p class="sub">${!room.team ? 'Every trial, whatever their team, with the senior staff who help them.' : room.trial ? 'This team’s trials, and the staff who help them.' : 'For this team’s staff. Trials can’t see it.'} <a href="/notifications/settings">Notification settings</a></p>
  <ol class="room" data-room="${path(id)}" data-version="${version}" aria-live="polite" aria-relevant="additions" tabindex="0" aria-label="Messages">${html}</ol>
  <p class="hint" data-room-empty${html ? ' hidden' : ''}>No messages yet. Say hi!</p>
  ${talk ? `<form class="composer" data-room-form method="post" action="${path(id)}">${csrfField(c)}<input type="hidden" name="reply_to" value="">
    <p class="replying" data-replying hidden><span></span><button type="button" aria-label="Stop replying">✕</button></p>
    <div class="entry"><textarea name="body" rows="1" maxlength="${MAX}" required aria-label="Message" placeholder="Message ${esc(room.name)} chat" data-people="${esc(JSON.stringify([...new Set(names.filter(([u]) => u !== p.id).map(([, n]) => n))].sort((a, b) => a.localeCompare(b))))}"></textarea>
      <button type="button" data-open="gifs" class="gif-open" aria-label="Pick a GIF">GIF</button><button type="button" data-open="emoji" aria-label="Pick an emoji">${icon('smile')}</button><button type="submit" aria-label="Send">${icon('send')}</button></div></form>` : '<p class="hint">You can read this chat, but only the team can write in it.</p>'}`, { script: '/room.js' });
}

const reply = (body, status = 200) => Response.json(body, { status, headers: PAGE_HEADERS });
async function poll(c) {
  const id = c.params.room, now = await c.ctx.db.one('SELECT version FROM staff_chat_rooms WHERE room=?', [id]);
  return reply(String(now?.version ?? 0) === c.url.searchParams.get('v') ? { same: true } : await load(c, id));
}

// --- Writing ---------------------------------------------------------------------------------------------------------
const changed = id => ['INSERT INTO staff_chat_rooms VALUES (?,1) ON CONFLICT (room) DO UPDATE SET version=version+1', [id]];
/** room.js does things without leaving the page, and wants a plain answer. */
const inPlace = handler => async c => {
  const js = c.request.headers.get('x-chat') === '1';
  try { const message = await handler(c); return typeof message !== 'string' ? message : js ? reply({ ok: true }) : done(path(c.params.room), message); } catch (e) {
    if (js && e instanceof UserError) return reply({ error: e.message }, 400);
    throw e;
  }
};

const send = inPlace(async c => {
  const { ctx, p } = c, id = c.params.room, now = ctx.now(), written = text(c.form, 'body', 'A message', { max: MAX });
  const target = intParam(c.form.get('reply_to')), quoted = target && await ctx.db.one('SELECT id, author_id FROM staff_chat_messages WHERE id=? AND room=?', [target, id]);
  if (target && !quoted) throw new UserError('The message you’re replying to was deleted.');
  const [{ gif, body: rest }, server] = await Promise.all([takeGif(ctx, written), look(ctx)]), body = typed(rest, server);
  const known = body.includes('@') ? await people(ctx, id) : [];
  const ids = [...new Set(splitMentions(body, known).flatMap(s => s.ids ?? []))];
  if (ids.length > PINGS) throw new UserError(`You can ping up to ${PINGS} people in one message. Use an announcement to reach the whole team.`);
  const mentions = known.filter(([u]) => ids.includes(u));
  const [{ rows }] = await ctx.db.batch([
    [`INSERT INTO staff_chat_messages (room, author_id, author_name, body, created_at, reply_to, mentions, gif, color) SELECT ?,?,?,?,?,?,?,?,?
      WHERE (SELECT COUNT(*) FROM staff_chat_messages WHERE author_id=? AND created_at>?) < ? RETURNING id`, [id, p.id, p.name, body, now, quoted?.id ?? null, JSON.stringify(mentions), gif, nameColor(server, p.roles), p.id, now - WINDOW, BURST]],
    changed(id)]);
  if (!rows.length) throw new UserError('You’re sending messages very fast. Wait a few seconds.');
  const to = [...new Set([...ids, ...(quoted ? [quoted.author_id] : [])])].filter(u => u !== p.id);
  if (to.length) await tell(ctx, p, id, rows[0].id, plain(body) || 'Sent a GIF', to, ids).catch(e => console.error('chat ping', e.message)); // the message itself is sent
  return 'Message sent.';
});

/** A notification for everyone pinged or replied to. It goes out as a push right away, or as a DM a little later if they haven't seen it. */
async function tell(ctx, p, id, messageId, body, to, pinged) {
  const now = ctx.now(), room = roomOf(id), here = (await Promise.all(to.map(async u => [u, await stillIn(ctx, u, id, true)]))).filter(([, ok]) => ok).map(([u]) => u);
  if (!here.length) return;
  const how = await ctx.db.all(`SELECT j.value id, COALESCE(f.push,'important') push, COALESCE(f.dm_chat,1) dm, EXISTS(SELECT 1 FROM staff_push_devices d WHERE d.user_id=j.value) device,
      EXISTS(SELECT 1 FROM staff_notifications n WHERE n.user_id=j.value AND n.kind='chat-dm' AND n.delivered_discord_at IS NOT NULL AND n.created_at>? AND n.link LIKE ?) recent
    FROM json_each(?) j LEFT JOIN staff_notify_prefs f ON f.user_id=j.value`, [now - DM_EVERY, `${path(id)}#%`, JSON.stringify(here)]);
  await ctx.db.batch(how.map(h => notifyStmt(h.id, h.dm && h.push !== 'off' && !h.device && !h.recent ? 'chat-dm' : 'chat',
    `${p.name} ${pinged.includes(h.id) ? 'pinged you' : 'replied to you'} in ${room.name} chat`, short(body, 200), `${path(id)}#m${messageId}`, `chat:${messageId}:${h.id}`, now)));
  await deliverNow(ctx);
}

const react = inPlace(async c => {
  const { ctx, p } = c, room = c.params.room, id = intParam(c.params.id), emoji = String(c.form.get('emoji') ?? '');
  const on = c.form.get('on') === '1'; // what they want, so a double click changes nothing
  if (!id || !await ctx.db.one('SELECT 1 FROM staff_chat_messages WHERE id=? AND room=?', [id, room])) throw new UserError('That message was deleted.');
  if (on) {
    const there = (await ctx.db.all('SELECT DISTINCT emoji FROM staff_chat_reactions WHERE message_id=?', [id])).map(r => r.emoji);
    if (!there.includes(emoji) && !await canReact(ctx, emoji)) throw new UserError('That reaction isn’t available.');
    if (!there.includes(emoji) && there.length >= KINDS) throw new UserError('That message has enough different reactions.');
  }
  await ctx.db.batch([on ? ['INSERT OR IGNORE INTO staff_chat_reactions VALUES (?,?,?,?,?)', [id, p.id, p.name, emoji, ctx.now()]]
    : ['DELETE FROM staff_chat_reactions WHERE message_id=? AND user_id=? AND emoji=?', [id, p.id, emoji]], changed(room)]);
  return on ? 'Reaction added.' : 'Reaction removed.';
});

/** Your own message, or anyone's if you run the room. */
const remove = inPlace(async c => {
  const { ctx, p } = c, room = c.params.room, id = intParam(c.params.id);
  const m = id && await ctx.db.one('DELETE FROM staff_chat_messages WHERE id=? AND room=? AND (author_id=? OR ?) RETURNING author_id', [id, room, p.id, canAnnounce(p, room) ? 1 : 0]);
  if (!m) return missing();
  await ctx.db.batch([
    ['DELETE FROM staff_chat_reactions WHERE message_id=?', [id]],
    ['DELETE FROM staff_notifications WHERE dedupe_key>? AND dedupe_key<?', [`chat:${id}:`, `chat:${id};`]], // what it said is gone from the bell too
    changed(room),
    ...(m.author_id !== p.id ? [auditStmt(p, 'chat.delete', 'chat', id, null, { room, author: m.author_id }, ctx.now())] : []),
  ]);
  return 'Message deleted.';
});

const read = { can: (p, { room }) => canReadRoom(p, room) }, talk = { can: (p, { room }) => canTalk(p, room) };
export const routes = [
  ['GET', '/team/:room/chat', read, page],
  ['GET', '/team/:room/chat/poll', read, poll],
  ['POST', '/team/:room/chat', talk, send],
  ['POST', '/team/:room/chat/:id/react', talk, react],
  ['POST', '/team/:room/chat/:id/delete', read, remove],
];
