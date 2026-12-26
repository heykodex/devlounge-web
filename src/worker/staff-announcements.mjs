/** Announcements: a team's head writes one, the team gets a notification, and Clover can post it in Discord with pings. */
import { esc } from './web.mjs';
import { ANNOUNCE_TEAMS, canAnnounce, canReadAnnouncements } from './staff-permissions.mjs';
import { auditStmt, notifyStmt, directory } from './staff-data.mjs';
import { view, done, missing, text, intParam, UserError } from './staff-kit.mjs';
import { empty, pill, when, csrfField, notice } from './staff-ui.mjs';

const WAIT = 120, LIMIT = 30; // seconds between two announcements for one team: a double click can't ping everyone twice
const GROUPS = { BASE: 'Staff', TRIAL: 'Trials', SENIOR: 'Seniors', TEAM: 'Everyone on the team' };
const isId = v => /^\d{17,20}$/.test(v ?? '');
const path = team => `/team/${team}/announcements`;

/** Who can be pinged: { BASE: { roles, users }, … }. The Support team's list comes from Clover's /staff command. */
async function targets(ctx, team) {
  const roles = ctx.staff.departments[ANNOUNCE_TEAMS[team].role] ?? {}, out = {};
  for (const rank of ['BASE', 'TRIAL', 'SENIOR']) if (isId(roles[rank])) out[rank] = { roles: [roles[rank]], users: [] };
  if (team === 'support') {
    const rows = await ctx.db.all("SELECT subject_type, subject_id FROM staff_teams WHERE team='support'", []);
    const of = type => rows.filter(r => r.subject_type === type && isId(r.subject_id)).map(r => r.subject_id);
    if (rows.length) out.TEAM = { roles: of('role').slice(0, 20), users: of('user').slice(0, 50) };
  }
  return out;
}
const channelOf = (ctx, team) => { const id = ctx.staff.channels?.[team]; return isId(id) ? id : null; };
const pingNames = a => JSON.parse(a.pings).map(g => GROUPS[g]).filter(Boolean).join(', ');

const STATE = { sent: ['Posted in Discord', 'ok'], failed: ['Not in Discord', 'warn'], sending: ['Sending', 'blue'] };
const card = (c, a, may) => `<article class="panel news" id="a${a.id}"><h3>${esc(a.title)} ${STATE[a.discord] ? pill(...STATE[a.discord]) : ''}</h3>
  <p class="hint">${esc(a.author_name)} · ${when(a.created_at)}${pingNames(a) ? ` · for ${esc(pingNames(a))}` : ''}${a.message_url ? ` · <a href="${esc(a.message_url)}" rel="noopener" target="_blank">Open in Discord</a>` : ''}</p>
  <p>${esc(a.body).replace(/\n/g, '<br>')}</p>
  ${a.discord === 'failed' && may ? `<form method="post" action="${path(a.team)}/${a.id}/send">${csrfField(c)}<button class="btn sm" type="submit">Try Discord again</button></form>` : ''}</article>`;

async function page(c) {
  const { ctx, p } = c, team = c.params.team, { name } = ANNOUNCE_TEAMS[team], may = canAnnounce(p, team);
  const rows = await ctx.db.all('SELECT * FROM staff_announcements WHERE team=? ORDER BY id DESC LIMIT ?', [team, LIMIT]);
  let form = '';
  if (may) {
    const groups = Object.keys(await targets(ctx, team)), channel = channelOf(ctx, team);
    const pings = !channel ? notice('Discord isn’t set up for this team yet, so this only shows up in the staff portal. The team still gets a notification there.')
      : groups.length ? `<fieldset class="checks"><legend>Ping in Discord</legend>${groups.map(g => `<label><input type="checkbox" name="ping" value="${g}"> ${esc(GROUPS[g])}</label>`).join('')}<small>Leave them all off to post without a ping.</small></fieldset>`
        : notice('It’s posted in Discord without a ping, because this team has no roles set up yet.');
    form = `<form class="stack panel" method="post" action="${path(team)}">${csrfField(c)}
      <label>Title<input type="text" name="title" maxlength="120" required></label>
      <label>Message<textarea name="body" maxlength="2000" required></textarea></label>
      ${pings}<div><button class="btn sm" type="submit">Post announcement</button></div></form><h3 class="sub-h">Earlier announcements</h3>`;
  }
  const body = `<h2>${esc(name)} announcements</h2><p class="sub">${may ? 'Everyone on the team gets a notification.' : 'News from the head of the team.'}</p>
  ${form}${rows.length ? rows.map(a => card(c, a, may)).join('') : empty('bell', 'Nothing announced yet', 'Announcements for this team show up here.')}`;
  return view('Announcements', `news-${team}`, body);
}

/** Posts it in the team's channel. Only the chosen roles and people are pinged, whatever the text says. */
async function toDiscord(ctx, a) {
  const all = await targets(ctx, a.team), picked = JSON.parse(a.pings).map(g => all[g]).filter(Boolean);
  const roles = [...new Set(picked.flatMap(t => t.roles))], users = [...new Set(picked.flatMap(t => t.users))], channel = channelOf(ctx, a.team);
  try {
    if (!channel) throw new Error('no channel');
    const m = await ctx.discord.send(channel, {
      ...(roles.length + users.length && { content: [...roles.map(r => `<@&${r}>`), ...users.map(u => `<@${u}>`)].join(' ') }),
      embeds: [{ title: a.title, description: a.body, color: 0x0a9bff, footer: { text: `${a.author_name} · ${ANNOUNCE_TEAMS[a.team].name}` } }],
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
const result = (team, ok) => (ok ? done(path(team), 'Announcement posted.')
  : done(path(team), 'It’s saved here, but Clover couldn’t post it in Discord. Check that Clover can send messages in the channel, then press “Try Discord again”.', 'err'));

async function post(c) {
  const { ctx, p } = c, team = c.params.team, now = ctx.now();
  const title = text(c.form, 'title', 'Title', { max: 120 }), body = text(c.form, 'body', 'Message', { max: 2000 });
  const channel = channelOf(ctx, team), possible = channel ? await targets(ctx, team) : {};
  const pings = [...new Set(c.form.getAll('ping').map(String))].filter(g => Object.hasOwn(possible, g));
  // One statement, so two clicks at the same moment can't both get through.
  const a = await ctx.db.one(`INSERT INTO staff_announcements (team, title, body, pings, author_id, author_name, discord, created_at)
    SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM staff_announcements WHERE team=? AND created_at>?) RETURNING *`,
  [team, title, body, JSON.stringify(pings), p.id, p.name, channel ? 'sending' : 'off', now, team, now - WAIT]);
  if (!a) throw new UserError('This team just got an announcement. Wait two minutes before the next one.');
  const people = (await directory(ctx, team)).filter(u => u.user_id !== p.id);
  await ctx.db.batch([
    auditStmt(p, 'announcement.post', 'announcement', a.id, null, { title, team, pings }, now),
    ...people.map(u => notifyStmt(u.user_id, 'announcement', `${ANNOUNCE_TEAMS[team].name}: ${title}`, body.length > 200 ? `${body.slice(0, 199)}…` : body, `${path(team)}#a${a.id}`, `announcement:${a.id}:${u.user_id}`, now)),
  ]);
  return result(team, !channel || await toDiscord(ctx, a));
}

async function retry(c) {
  const id = intParam(c.params.id), team = c.params.team;
  const a = id && await c.ctx.db.one("UPDATE staff_announcements SET discord='sending' WHERE id=? AND team=? AND discord='failed' RETURNING *", [id, team]);
  if (!a) return missing();
  return result(team, await toDiscord(c.ctx, a));
}

const read = { can: (p, { team }) => canReadAnnouncements(p, team) }, write = { can: (p, { team }) => canAnnounce(p, team) };
export const routes = [
  ['GET', '/team/:team/announcements', read, page],
  ['POST', '/team/:team/announcements', write, post],
  ['POST', '/team/:team/announcements/:id/send', write, retry],
];
