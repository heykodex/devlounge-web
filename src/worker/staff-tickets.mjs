/**
 * Support > Tickets. Each category belongs to a team (TICKET_TEAMS). The first staff member to reply takes the ticket, and from
 * then on only they, seniors of that team and administrators can open it.
 */
import { esc, stamp } from './web.mjs';
import { UserError, randomId } from './util.mjs';
import { ticketRank, ticketsAccess, principalFrom } from './staff-permissions.mjs';
import { resolveStaff } from './staff-identity.mjs';
import { teamsOf } from './staff-data.mjs';
import { view, done, missing, forbidden, PAGE_HEADERS } from './staff-kit.mjs';
import { empty, pill, when, csrfField, confirm } from './staff-ui.mjs';
import { change } from './appeals-data.mjs';
import { CATEGORIES, STATUS_LABEL, TICKET_ID, MESSAGE_MAX, audit, messageStmt, imageStmts, noticeStmt, staffNotices, ticketStaff, readMessage, thread, formImages, imageResponse, deliverDms } from './tickets-data.mjs';

const PER_PAGE = 25, SENIOR = 3;
const TONE = { open: 'warn', awaiting_user: '', awaiting_staff: 'blue', closed: '' };
const ACTION = { 'ticket.created': 'opened the ticket', 'ticket.taken': 'took the ticket', 'ticket.released': 'released it', 'ticket.given': 'gave it to someone else', 'ticket.closed': 'closed it', 'ticket.reopened': 'reopened it', 'access.denied': 'tried to open it without access' };
const me = p => ({ id: p.id, name: p.name });
const senior = (p, cat) => ticketRank(p, cat) >= SENIOR;
export const canSee = (p, t) => ticketRank(p, t.category) > 0 && (senior(p, t.category) || !t.assigned_to || t.assigned_to === p.id);

async function list(c) {
  const { ctx, p, url } = c, mine = Object.keys(CATEGORIES).filter(k => ticketRank(p, k) > 0);
  const cat = mine.includes(url.searchParams.get('type')) ? url.searchParams.get('type') : '';
  const status = url.searchParams.get('status') === 'closed' ? 'closed' : 'open';
  const q = String(url.searchParams.get('q') ?? '').trim().slice(0, 60), page = Math.min(1000, Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1));
  // What someone may not open is left out in SQL, so it never shows up in a list, a count or a search.
  const scope = [], args = [];
  for (const k of mine) if (senior(p, k)) { scope.push('t.category=?'); args.push(k); } else { scope.push('(t.category=? AND (t.assigned_to IS NULL OR t.assigned_to=?))'); args.push(k, p.id); }
  const base = `(${scope.join(' OR ')}) AND t.status${status === 'closed' ? '=' : '!='}'closed'`;
  let where = base; const more = [...args];
  if (cat) { where += ' AND t.category=?'; more.push(cat); }
  if (q) { where += ' AND (instr(lower(t.id), lower(?))>0 OR instr(lower(t.user_username), lower(?))>0 OR instr(lower(t.subject), lower(?))>0 OR t.user_discord_id=?)'; more.push(q, q, q, q); }
  const [rows, counts] = await Promise.all([
    ctx.db.all(`SELECT t.* FROM support_tickets t WHERE ${where} ORDER BY t.status='awaiting_user', t.updated_at ${status === 'closed' ? 'DESC' : 'ASC'}, t.id LIMIT ? OFFSET ?`, [...more, PER_PAGE + 1, (page - 1) * PER_PAGE]),
    ctx.db.all(`SELECT t.category, COUNT(*) n FROM support_tickets t WHERE ${base} GROUP BY t.category`, args),
  ]);
  const n = Object.fromEntries(counts.map(r => [r.category, Number(r.n)]));
  const link = extra => { const s = new URLSearchParams(Object.entries({ type: cat, status: status === 'closed' ? status : '', q, ...extra }).filter(e => e[1])); return esc(`/tickets${s.size ? `?${s}` : ''}`); };
  const tab = (k, label, count) => `<a href="${link({ type: k })}"${k === cat ? ' aria-current="page"' : ''}>${esc(label)} <span class="hint">${count}</span></a>`;
  const next = rows.length > PER_PAGE;
  return view('Tickets', 'tickets', `
    <nav class="tabs" aria-label="Type">${tab('', 'All', Object.values(n).reduce((a, b) => a + b, 0))}${mine.map(k => tab(k, CATEGORIES[k].label, n[k] ?? 0)).join('')}</nav>
    <form class="filters" method="get" action="/tickets">${cat ? `<input type="hidden" name="type" value="${cat}">` : ''}<input type="search" name="q" value="${esc(q)}" placeholder="Title, username, Discord ID or ticket ID" aria-label="Search">
      <select name="status" aria-label="Status"><option value="">Open</option><option value="closed"${status === 'closed' ? ' selected' : ''}>Closed</option></select><button class="btn sm" type="submit">Search</button></form>
    ${rows.length ? `<div class="panel flush"><table class="tbl"><thead><tr><th>Ticket</th><th>Member</th><th>Status</th><th>Taken by</th><th>Last activity</th></tr></thead><tbody>${rows.slice(0, PER_PAGE).map(t => `<tr>
      <td><a href="/tickets/${t.id}"><b>${esc(t.subject)}</b></a><br><span class="hint">${esc(CATEGORIES[t.category].label)} · ${esc(t.id)}</span></td><td>${esc(t.user_username)}</td><td>${pill(STATUS_LABEL[t.status], TONE[t.status])}</td>
      <td>${t.assigned_name ? esc(t.assigned_name) : '<span class="hint">Nobody yet</span>'}</td><td>${when(t.updated_at)}</td></tr>`).join('')}</tbody></table></div>`
      : empty('inbox', q || cat ? 'No tickets match' : status === 'closed' ? 'No closed tickets' : 'No open tickets', q || cat ? 'Try a different type or search.' : 'New tickets show up here.')}
    ${page > 1 || next ? `<p class="pager">${page > 1 ? `<a class="ghost sm" href="${link({ page: page - 1 })}">Previous</a>` : ''} ${next ? `<a class="ghost sm" href="${link({ page: page + 1 })}">Next</a>` : ''}</p>` : ''}`);
}

/** Loads the ticket and applies the rule at the top of this file, for every page, picture and form. */
async function open(c, { full = false } = {}) {
  const t = TICKET_ID.test(c.params.id) && await c.ctx.db.one('SELECT * FROM support_tickets WHERE id=?', [c.params.id]);
  if (!t) return { res: missing() };
  if (!canSee(c.p, t) || (full && !senior(c.p, t.category))) {
    await c.ctx.db.batch([audit(t.id, me(c.p), 'access.denied', { path: c.url.pathname }, c.ctx.now())]);
    return { res: forbidden() };
  }
  return { t };
}
const guarded = (fn, opts) => async c => { const got = await open(c, opts); return got.res ?? fn(c, got.t); };
const nameOf = (m, t) => (m.author_type === 'user' ? t.user_username : m.author_name);

async function ticket(c, t) {
  const { ctx, p } = c, closed = t.status === 'closed', boss = senior(p, t.category), at = `/tickets/${t.id}`;
  const [messages, pics, trail, people] = await Promise.all([thread(ctx, t.id), formImages(ctx, t.id),
    ctx.db.all('SELECT actor_name, action, at FROM support_audit_logs WHERE ticket_id=? ORDER BY id DESC LIMIT 50', [t.id]), boss && !closed ? ticketStaff(ctx, t.category) : []]);
  const img = id => `<a href="${at}/image/${id}" target="_blank" rel="noopener"><img src="${at}/image/${id}" alt="Attached picture" loading="lazy"></a>`;
  const post = (action, label) => `<form method="post" action="${at}/${action}">${csrfField(c)}<button class="ghost sm" type="submit">${label}</button></form>`;
  const tools = closed ? post('reopen', 'Reopen') : [
    t.assigned_to ? post('release', t.assigned_to === p.id ? 'Let someone else take it' : 'Release') : post('claim', 'Take this ticket'),
    boss && people.length ? `<form class="inline" method="post" action="${at}/assign">${csrfField(c)}<select name="to" aria-label="Give to" required><option value="">Give to…</option>${people.map(x => `<option value="${esc(x.user_id)}">${esc(x.name)}</option>`).join('')}</select><button class="ghost sm" type="submit">Give</button></form>` : '',
    confirm(c, { id: 'close', open: 'Close ticket', title: 'Close this ticket?', text: 'The member is told, and can’t reply any more. The chat is kept.', action: `${at}/close`, confirmLabel: 'Close ticket', danger: true })].join('');
  return view(t.subject, 'tickets', `<p class="crumb"><a href="/tickets">Tickets</a></p>
    <div class="head"><h2>${esc(CATEGORIES[t.category].label)}</h2><span id="chat-status">${pill(STATUS_LABEL[t.status], TONE[t.status])}</span></div>
    <p class="sub">${esc(t.user_username)} · ${esc(t.user_discord_id)} · ${esc(t.id)} · ${t.assigned_name ? `taken by ${esc(t.assigned_name)}` : 'nobody has taken it yet'}</p>
    <div class="toolbar">${tools}</div>
    <div class="panel"><dl class="facts">${JSON.parse(t.answers_json).map(([q, a]) => `<div class="wide"><dt>${esc(q)}</dt><dd class="prose">${esc(a)}</dd></div>`).join('')}</dl>${pics.length ? `<p class="pics">${pics.map(x => img(x.id)).join('')}</p>` : ''}
      <p class="hint">Sent ${when(t.created_at)}. Links come from the member, so open them with care.</p></div>
    <h3 class="sub-h">Chat</h3>
    <ol class="thread" data-chat data-poll="${at}/poll" data-image="${at}/image/" data-after="${messages.at(-1)?.id ?? 0}" aria-live="polite">${messages.map(m => `<li class="msg ${m.author_type}"><div class="who"><b>${esc(nameOf(m, t))}</b><time>${when(m.created_at)}</time></div>${m.body ? `<div class="body">${esc(m.body)}</div>` : ''}${m.pics.length ? `<p class="pics">${m.pics.map(img).join('')}</p>` : ''}</li>`).join('')}</ol>
    ${messages.length ? '' : '<p class="hint" data-chat-empty>No messages yet. The first person to reply takes the ticket.</p>'}
    ${closed ? '' : `<form class="stack wide" data-chat-form method="post" action="${at}/message" enctype="multipart/form-data">${csrfField(c)}<label>Message to ${esc(t.user_username)}<textarea name="body" maxlength="${MESSAGE_MAX}"></textarea></label>
      <input type="file" name="images" accept="image/png,image/jpeg,image/webp,image/gif" multiple aria-label="Add pictures">
      <div><button class="btn sm" type="submit">Send</button> <span class="hint">The member sees “DevLounge Staff”, not your name.</span></div></form>`}
    <p class="hint" data-chat-closed${closed ? '' : ' hidden'}>This ticket is closed${t.closed_by_name ? `. Closed by ${esc(t.closed_by_name)}` : ''}.</p>
    <details><summary>History</summary><ul class="audit">${trail.map(a => `<li><span class="hint">${when(a.at)}</span> <b>${esc(a.actor_name)}</b> ${esc(ACTION[a.action] ?? a.action)}</li>`).join('')}</ul></details>`, { script: '/chat.js' });
}

async function poll(c, t) {
  const messages = await thread(c.ctx, t.id, Math.max(0, parseInt(c.url.searchParams.get('after'), 10) || 0));
  return Response.json({ label: STATUS_LABEL[t.status], pill: `pill ${TONE[t.status]}`, closed: t.status === 'closed',
    messages: messages.map(m => ({ id: m.id, type: m.author_type, name: nameOf(m, t), body: m.body, at: stamp(m.created_at), pics: m.pics })) }, { headers: PAGE_HEADERS });
}

// --- Actions -----------------------------------------------------------------------------------------------------
const STALE = 'This ticket changed while you were looking at it. Reload it and try again.';
const back = (t, message) => done(`/tickets/${t.id}`, message);
/** Every change only applies while the ticket still belongs to the same person as when it was loaded. */
const apply = async (c, t, set, args, follow, state = "status!='closed'") => {
  if (!(await change(c.ctx, [`UPDATE support_tickets SET ${set}, updated_at=? WHERE id=? AND ${state} AND assigned_to IS ?`, [...args, c.ctx.now(), t.id, t.assigned_to]], follow))) throw new UserError(STALE);
};

async function message(c, t) {
  const json = c.request.headers.get('x-chat') === '1';
  try {
    const { ctx, p } = c, { body, pics } = await readMessage(c.form), now = ctx.now(), ref = randomId();
    const waiting = await ctx.db.one('SELECT 1 FROM support_notifications WHERE ticket_id=? AND read_at IS NULL', [t.id]); // one Discord message until they've read it
    await apply(c, t, "status='awaiting_user', assigned_to=COALESCE(assigned_to,?), assigned_name=COALESCE(assigned_name,?)", [p.id, p.name], [
      messageStmt(t.id, ref, 'staff', me(p), body, now), ...imageStmts(t.id, ref, pics, now),
      ...(t.assigned_to ? [] : [audit(t.id, me(p), 'ticket.taken', null, now)]),
      ...(waiting ? [] : [noticeStmt(t, 'Staff replied to your ticket', `There’s a new message about “${t.subject}”.`, now)])]);
    await deliverDms(ctx, t);
    return json ? Response.json({ ok: true }, { headers: PAGE_HEADERS }) : back(t, 'Message sent.');
  } catch (e) {
    if (json && e instanceof UserError) return Response.json({ error: e.message }, { status: 400, headers: PAGE_HEADERS });
    throw e;
  }
}
async function claim(c, t) {
  if (t.assigned_to) throw new UserError('Someone already took this ticket.');
  await apply(c, t, 'assigned_to=?, assigned_name=?', [c.p.id, c.p.name], [audit(t.id, me(c.p), 'ticket.taken', null, c.ctx.now())]);
  return back(t, 'It’s yours. Only you and senior staff can open it now.');
}
async function release(c, t) {
  await apply(c, t, 'assigned_to=NULL, assigned_name=NULL', [], [audit(t.id, me(c.p), 'ticket.released', { from: t.assigned_to }, c.ctx.now())]);
  return back(t, 'Anyone on the team can take this ticket now.');
}
async function assign(c, t) {
  const { ctx, p } = c, id = String(c.form.get('to') ?? ''), now = ctx.now();
  const member = /^\d{17,20}$/.test(id) && await ctx.discord.getMember(ctx.config.guildId, id); // their roles right now, not when the list was made
  const identity = member && resolveStaff(member.roles ?? [], ctx.staff);
  const them = identity?.authorized && principalFrom(identity, { id }, { managementIds: ctx.config.managementUserIds, teams: await teamsOf(ctx, id, member.roles) });
  if (!them || !ticketRank(them, t.category)) throw new UserError('That person can’t handle this kind of ticket.');
  const name = (await ctx.db.one('SELECT name FROM staff_activity WHERE user_id=?', [id]))?.name ?? member.user?.global_name ?? member.user?.username ?? id;
  await apply(c, t, 'assigned_to=?, assigned_name=?', [id, name], [audit(t.id, me(p), 'ticket.given', { to: id }, now), ...(id === p.id ? [] : staffNotices(t, [{ user_id: id }], 'You were given a ticket', `${p.name} gave you “${t.subject}”.`, now))]);
  return back(t, `Given to ${name}.`);
}
async function close(c, t) {
  const now = c.ctx.now();
  await apply(c, t, "status='closed', closed_by_name=?, closed_at=?", [c.p.name, now], [messageStmt(t.id, randomId(), 'system', null, 'Staff closed this ticket.', now), audit(t.id, me(c.p), 'ticket.closed', null, now),
    noticeStmt(t, 'Your ticket was closed', `Staff closed “${t.subject}”. You can still read the chat, and open a new ticket any time.`, now)]);
  await deliverDms(c.ctx, t);
  return back(t, 'Ticket closed.');
}
async function reopen(c, t) {
  const now = c.ctx.now();
  await apply(c, t, "status='awaiting_staff', closed_by_name=NULL, closed_at=NULL", [], [messageStmt(t.id, randomId(), 'system', null, 'Staff reopened this ticket.', now), audit(t.id, me(c.p), 'ticket.reopened', null, now),
    noticeStmt(t, 'Your ticket was reopened', `You can reply to “${t.subject}” again.`, now)], "status='closed'");
  await deliverDms(c.ctx, t);
  return back(t, 'Ticket reopened.');
}

const access = { can: ticketsAccess };
export const routes = [
  ['GET', '/tickets', access, list],
  ['GET', '/tickets/:id', access, guarded(ticket)],
  ['GET', '/tickets/:id/poll', access, guarded(poll)],
  ['GET', '/tickets/:id/image/:image', access, guarded(async (c, t) => (await imageResponse(c.ctx, t.id, c.params.image, PAGE_HEADERS)) ?? missing())],
  ['POST', '/tickets/:id/message', access, guarded(message)],
  ['POST', '/tickets/:id/claim', access, guarded(claim)],
  ['POST', '/tickets/:id/release', access, guarded(release)],
  ['POST', '/tickets/:id/assign', access, guarded(assign, { full: true })],
  ['POST', '/tickets/:id/close', access, guarded(close)],
  ['POST', '/tickets/:id/reopen', access, guarded(reopen)],
];
