/** Announcements: a team's head writes one for the team or its trials, they get a notification, and the DevLounge bot can post it in Discord with pings. */
import { esc } from './web.mjs';
import { roomOf, canAnnounce, canReadRoom } from './staff-permissions.mjs';
import { COMMAND_TEAMS } from './staff-identity.mjs';
import { auditStmt, notifyStmt, directory } from './staff-data.mjs';
import { view, done, missing, text, intParam, UserError } from './staff-kit.mjs';
import { empty, pill, when, csrfField, notice } from './staff-ui.mjs';
import { deliverNow } from './staff-delivery.mjs';
import { roomTabs, activeId } from './staff-chat.mjs';

const WAIT = 120, LIMIT = 30; // seconds between two announcements for one room: a double click can't ping everyone twice
const GROUPS = { BASE: 'Staff', TRIAL: 'Trials', SENIOR: 'Seniors', TEAM: 'Everyone on the team', INTERN: 'All trials' };
const isId = v => /^\d{17,20}$/.test(v ?? '');
const path = room => `/team/${room}/announcements`;

/** Who can be pinged: { BASE: { roles, users }, … }. For Support and Marketplace, that includes who was added with the DevLounge bot's /staff command. */
async function targets(ctx, id) {
  const room = roomOf(id), out = {};
  if (!room.team) return isId(ctx.staff.access.INTERN) ? { INTERN: { roles: [ctx.staff.access.INTERN], users: [] } } : out;
  const roles = ctx.staff.departments[room.role] ?? {};
  for (const rank of room.trial ? ['TRIAL'] : ['BASE', 'SENIOR']) if (isId(roles[rank])) out[rank] = { roles: [roles[rank]], users: [] };
  if (!room.trial && Object.values(COMMAND_TEAMS).includes(room.team)) {
    const rows = await ctx.db.all("SELECT subject_type, subject_id FROM staff_teams WHERE team=?", [room.team]);
    const of = type => rows.filter(r => r.subject_type === type && isId(r.subject_id)).map(r => r.subject_id);
    if (rows.length) out.TEAM = { roles: of('role').slice(0, 20), users: of('user').slice(0, 50) };
  }
  return out;
}
const channelOf = (ctx, room) => { const id = ctx.staff.channels?.[room]; return isId(id) ? id : null; };
const pingNames = a => JSON.parse(a.pings).map(g => GROUPS[g]).filter(Boolean).join(', ');
const byDm = a => JSON.parse(a.pings).includes('DM');
const readers = async (c, room) => (await directory(c.ctx, `room:${room}`)).filter(u => u.user_id !== c.p.id);

const STATE = { sent: ['Posted in Discord', 'ok'], failed: ['Not in Discord', 'warn'], sending: ['Sending', 'blue'] };
const card = (c, a, may) => `<article class="panel news" id="a${a.id}"><h3>${esc(a.title)} ${STATE[a.discord] ? pill(...STATE[a.discord]) : ''}</h3>
  <p class="hint">${esc(a.author_name)} · ${when(a.created_at)}${pingNames(a) ? ` · for ${esc(pingNames(a))}` : ''}${byDm(a) ? ' · also as a DM' : ''}${a.message_url ? ` · <a href="${esc(a.message_url)}" rel="noopener" target="_blank">Open in Discord</a>` : ''}</p>
  <p>${esc(a.body).replace(/\n/g, '<br>')}</p>
  ${a.discord === 'failed' && may ? `<form method="post" action="${path(a.room)}/${a.id}/send">${csrfField(c)}<button class="btn sm" type="submit">Try Discord again</button></form>` : ''}</article>`;

async function page(c) {
  const { ctx, p } = c, room = c.params.room, { name } = roomOf(room), may = canAnnounce(p, room);
  const rows = await ctx.db.all('SELECT * FROM staff_announcements WHERE room=? ORDER BY id DESC LIMIT ?', [room, LIMIT]);
  let form = '';
  if (may) {
    const groups = Object.keys(await targets(ctx, room)), channel = channelOf(ctx, room), people = (await readers(c, room)).length;
    const pings = !channel ? notice('Discord has no channel for these announcements yet, so there’s no ping. Everyone still gets a notification in the staff portal.')
      : groups.length ? `<fieldset class="checks"><legend>Ping in Discord</legend>${groups.map(g => `<label><input type="checkbox" name="ping" value="${g}"> ${esc(GROUPS[g])}</label>`).join('')}<small>Leave them all off to post without a ping.</small></fieldset>`
        : notice('It’s posted in Discord without a ping, because there’s no role set up for them yet.');
    form = `<form class="stack panel" method="post" action="${path(room)}">${csrfField(c)}
      <label>Title<input type="text" name="title" maxlength="120" required></label>
      <label>Message<textarea name="body" maxlength="2000" required></textarea></label>
      ${pings}
      ${people ? `<fieldset class="checks"><legend>Direct message</legend><label><input type="checkbox" name="dm" value="1"> DM them too</label><small>The DevLounge bot messages the ${people === 1 ? 'one person' : `${people} people`} here who ${people === 1 ? 'has' : 'have'} opened the staff portal. Best for things they can’t miss.</small></fieldset>` : ''}
      <div><button class="btn sm" type="submit">Post announcement</button></div></form><h3 class="sub-h">Earlier announcements</h3>`;
  }
  const body = `${roomTabs(p, room, 'announcements')}<h2>${esc(name)} announcements</h2><p class="sub">${may ? `${roomOf(room).trial ? 'Trials' : 'Everyone on the team'} get${roomOf(room).trial ? '' : 's'} a notification.` : 'News from your Department Head.'}</p>
  ${form}${rows.length ? rows.map(a => card(c, a, may)).join('') : empty('bell', 'Nothing announced yet', 'Announcements show up here.')}`;
  return view('Announcements', activeId('news', room), body);
}

/** Posts it in the team's channel. Only the chosen roles and people are pinged, whatever the text says. */
async function toDiscord(ctx, a) {
  const all = await targets(ctx, a.room), picked = JSON.parse(a.pings).map(g => all[g]).filter(Boolean);
  const roles = [...new Set(picked.flatMap(t => t.roles))], users = [...new Set(picked.flatMap(t => t.users))], channel = channelOf(ctx, a.room);
  try {
    if (!channel) throw new Error('no channel');
    const m = await ctx.discord.send(channel, {
      ...(roles.length + users.length && { content: [...roles.map(r => `<@&${r}>`), ...users.map(u => `<@${u}>`)].join(' ') }),
      embeds: [{ title: a.title, description: a.body, color: 0x0a9bff, footer: { text: `${a.author_name} · ${roomOf(a.room).name}` } }],
      allowed_mentions: { parse: [], roles, users },
    });
    await ctx.db.exec("UPDATE staff_announcements SET discord='sent', message_url=? WHERE id=?", [`https://discord.com/channels/${ctx.config.guildId}/${channel}/${m.id}`, a.id]);
    return true;
  } catch (e) {
    console.error('announcement', a.id, e.message);
    await ctx.db.exec("UPDATE staff_announcements SET discord='failed' WHERE id=?", [a.id]);
    return false;
  }
}
const result = (room, ok) => (ok ? done(path(room), 'Announcement posted.')
  : done(path(room), 'It’s saved here, but the DevLounge bot couldn’t post it in Discord. Check that the DevLounge bot can send messages in the channel, then press “Try Discord again”.', 'err'));

async function post(c) {
  const { ctx, p } = c, room = c.params.room, now = ctx.now();
  const title = text(c.form, 'title', 'Title', { max: 120 }), body = text(c.form, 'body', 'Message', { max: 2000 });
  const channel = channelOf(ctx, room), possible = channel ? await targets(ctx, room) : {};
  const pings = [...new Set(c.form.getAll('ping').map(String))].filter(g => Object.hasOwn(possible, g)), dm = c.form.get('dm') === '1';
  // One statement, so two clicks at the same moment can't both get through.
  const a = await ctx.db.one(`INSERT INTO staff_announcements (room, title, body, pings, author_id, author_name, discord, created_at)
    SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM staff_announcements WHERE room=? AND created_at>?) RETURNING *`,
  [room, title, body, JSON.stringify(dm ? [...pings, 'DM'] : pings), p.id, p.name, channel ? 'sending' : 'off', now, room, now - WAIT]);
  if (!a) throw new UserError('They just got an announcement. Wait two minutes before the next one.');
  const people = await readers(c, room);
  await ctx.db.batch([
    auditStmt(p, 'announcement.post', 'announcement', a.id, null, { title, room, pings, dm }, now),
    ...people.map(u => notifyStmt(u.user_id, dm ? 'announcement-dm' : 'announcement', `${roomOf(room).name}: ${title}`, body.length > 200 && !dm ? `${body.slice(0, 199)}…` : body, `${path(room)}#a${a.id}`, `announcement:${a.id}:${u.user_id}`, now)),
  ]);
  const ok = !channel || await toDiscord(ctx, a);
  await deliverNow(ctx); // the rest follow within minutes
  return result(room, ok);
}

async function retry(c) {
  const id = intParam(c.params.id), room = c.params.room;
  const a = id && await c.ctx.db.one("UPDATE staff_announcements SET discord='sending' WHERE id=? AND room=? AND discord='failed' RETURNING *", [id, room]);
  if (!a) return missing();
  return result(room, await toDiscord(c.ctx, a));
}

const read = { can: (p, { room }) => canReadRoom(p, room) }, write = { can: (p, { room }) => canAnnounce(p, room) };
export const routes = [
  ['GET', '/team/:room/announcements', read, page],
  ['POST', '/team/:room/announcements', write, post],
  ['POST', '/team/:room/announcements/:id/send', write, retry],
];
