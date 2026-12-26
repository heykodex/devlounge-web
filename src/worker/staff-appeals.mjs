/**
 * Moderator > Ban / Mute / Warning Appeals.
 *
 * The privacy rule: once a ticket is claimed, only the moderator who claimed it and Senior/Head Moderators,
 * Administrators and management can see or touch it. That is decided here, on the server, for every page, form and file.
 */
import { esc, stamp, statusOf } from './web.mjs';
import { UserError, RECORD_ID, randomId } from './util.mjs';
import { appealsFull, appealsAccess, moderationRank } from './staff-permissions.mjs';
import { directory, memberOf } from './staff-data.mjs';
import { view, done, missing, forbidden, text, PAGE_HEADERS } from './staff-kit.mjs';
import { empty, pill, when, day, csrfField, confirm } from './staff-ui.mjs';
import { bot, botConfigured, durationText } from './staff-moderator.mjs';
import { CATEGORIES, STATUS_LABEL, STATUSES, TICKET_ID, MAX, audit, userNotice, staffNotice, deliverDms, change } from './appeals-data.mjs';

const PER_PAGE = 20;
const TONE = { open: 'blue', claimed: 'blue', awaiting_user: 'warn', awaiting_staff: 'blue', closed: '' };
const statusPill = s => pill(STATUS_LABEL[s] ?? s, TONE[s]);
const lower = c => CATEGORIES[c].label.toLowerCase();

/** Who may see this ticket at all. */
export const canSee = (p, t) => appealsFull(p) || !t.assigned_to || t.assigned_to === p.id;
/** Who may message, decide or close it: the person who claimed it, or a Senior Moderator and above. */
export const canAct = (p, t) => appealsFull(p) || t.assigned_to === p.id;
const me = p => ({ id: p.id, name: p.name });

// --- Lists ------------------------------------------------------------------------------------------------
async function list(c) {
  const { ctx, p } = c, cat = c.params.cat;
  if (!CATEGORIES[cat]) return missing();
  const full = appealsFull(p), q = String(c.url.searchParams.get('q') ?? '').trim().slice(0, 60);
  const status = STATUSES.includes(c.url.searchParams.get('status')) ? c.url.searchParams.get('status') : '';
  const sort = ['new', 'old', 'updated'].includes(c.url.searchParams.get('sort')) ? c.url.searchParams.get('sort') : 'updated';
  const page = Math.min(1000, Math.max(1, parseInt(c.url.searchParams.get('page'), 10) || 1));
  // Hidden tickets are filtered in SQL, so they never appear in a list, a count or a search result.
  const base = ['t.category=?'], baseArgs = [cat];
  if (!full) { base.push('(t.assigned_to IS NULL OR t.assigned_to=?)'); baseArgs.push(p.id); }
  const where = [...base], args = [...baseArgs];
  if (status) { where.push('t.status=?'); args.push(status); }
  if (q) { where.push('(instr(lower(t.id), lower(?))>0 OR instr(lower(t.user_username), lower(?))>0 OR t.user_discord_id=?)'); args.push(q, q, q); }
  const order = { new: 't.created_at DESC', old: 't.created_at ASC', updated: 't.updated_at DESC' }[sort];
  const [rows, total, counts] = await Promise.all([
    ctx.db.all(`SELECT t.id, t.user_username, t.user_discord_id, t.status, t.assigned_name, t.created_at, t.updated_at, r.issued_at, r.id AS record_id
      FROM appeal_tickets t LEFT JOIN moderation_records r ON r.id=t.record_id WHERE ${where.join(' AND ')} ORDER BY ${order}, t.id LIMIT ? OFFSET ?`, [...args, PER_PAGE, (page - 1) * PER_PAGE]),
    ctx.db.one(`SELECT COUNT(*) n FROM appeal_tickets t WHERE ${where.join(' AND ')}`, args),
    ctx.db.all(`SELECT t.status, COUNT(*) n FROM appeal_tickets t WHERE ${base.join(' AND ')} GROUP BY t.status`, baseArgs),
  ]);
  const n = Object.fromEntries(counts.map(r => [r.status, Number(r.n)])), all = Object.values(n).reduce((a, b) => a + b, 0);
  const link = (extra = {}) => { const u = new URLSearchParams({ ...(status && { status }), ...(q && { q }), sort, ...extra }); return `/mod/appeals/${cat}?${u}`; };
  const tabs = [['', 'All', all], ...STATUSES.map(s => [s, STATUS_LABEL[s], n[s] ?? 0])]
    .map(([k, label, count]) => `<a href="${esc(link({ status: k, page: 1 }).replace(/status=&?/, ''))}"${k === status ? ' aria-current="page"' : ''}>${esc(label)} <span class="hint">${count}</span></a>`).join('');
  const pages = Math.max(1, Math.ceil(Number(total.n) / PER_PAGE));
  const table = rows.length ? `<div class="panel flush"><table class="tbl"><thead><tr><th>Ticket</th><th>Member</th><th>Original action</th><th>Date</th><th>Status</th><th>Assigned</th></tr></thead><tbody>${rows.map(t => `<tr>
    <td><a href="/mod/appeals/t/${esc(t.id)}"><b>${esc(t.id)}</b></a></td><td>${esc(t.user_username)}<br><span class="hint">${esc(t.user_discord_id)}</span></td>
    <td>${esc(CATEGORIES[cat].label)}${t.record_id ? ` <a class="hint" href="/modlogs/${esc(t.record_id)}">${esc(t.record_id.slice(0, 8))}</a>` : ''}</td>
    <td>${day(t.issued_at)}<br><span class="hint">appealed ${day(t.created_at)}</span></td><td>${statusPill(t.status)}</td><td>${t.assigned_name ? esc(t.assigned_name) : '<span class="hint">Unclaimed</span>'}</td></tr>`).join('')}</tbody></table></div>`
    : empty('inbox', q || status ? 'No tickets match' : `No ${lower(cat)} appeals yet`, q || status ? 'Try a different filter or search.' : 'When a member appeals, the ticket shows up here.');
  const nav = CATEGORIES;
  const body = `<h2>${esc(nav[cat].label)} Appeals</h2><p class="sub">${full ? 'You can see every ticket, including claimed ones.' : 'You can see unclaimed tickets and the ones you’ve claimed. Claim a ticket to reply to it.'}</p>
  <nav class="tabs" aria-label="Status">${tabs}</nav>
  <form class="filters" method="get" action="/mod/appeals/${cat}"><input type="search" name="q" value="${esc(q)}" placeholder="Ticket ID, username or Discord ID" aria-label="Search">
    ${status ? `<input type="hidden" name="status" value="${esc(status)}">` : ''}
    <select name="sort" aria-label="Sort"><option value="updated"${sort === 'updated' ? ' selected' : ''}>Recently updated</option><option value="new"${sort === 'new' ? ' selected' : ''}>Newest first</option><option value="old"${sort === 'old' ? ' selected' : ''}>Oldest first</option></select>
    <button class="btn sm" type="submit">Search</button></form>
  ${table}
  ${pages > 1 ? `<p class="pager">${page > 1 ? `<a class="ghost sm" href="${esc(link({ page: page - 1 }))}">Previous</a>` : ''} <span class="hint">Page ${page} of ${pages}</span> ${page < pages ? `<a class="ghost sm" href="${esc(link({ page: page + 1 }))}">Next</a>` : ''}</p>` : ''}`;
  return view(`${nav[cat].label} Appeals`, `appeals-${cat}`, body);
}

// --- One ticket -------------------------------------------------------------------------------------------
/** Loads a ticket and applies the privacy rule. Anyone who may not see it gets the same "no access" page, and the attempt is logged. */
async function open(c, { act = false, full = false } = {}) {
  const id = c.params.id;
  if (!TICKET_ID.test(id ?? '')) return { res: missing() };
  const t = await c.ctx.db.one('SELECT * FROM appeal_tickets WHERE id=?', [id]);
  if (!t) return { res: missing() };
  if (!canSee(c.p, t) || (full && !appealsFull(c.p)) || (act && !canAct(c.p, t))) {
    await c.ctx.db.batch([audit(t.id, 'staff', me(c.p), 'access.denied', { method: c.request.method, path: c.url.pathname }, c.ctx.now())]).catch(() => {});
    return { res: forbidden() };
  }
  return { t };
}
const back = t => `/mod/appeals/t/${t.id}`;
const sender = c => ({ ...me(c.p) });

async function ticket(c) {
  const { ctx, p } = c, got = await open(c);
  if (got.res) return got.res;
  const t = got.t, full = appealsFull(p), act = canAct(p, t), closed = t.status === 'closed';
  const [record, evidence, messages, decisions, assignments, trail, people] = await Promise.all([
    ctx.db.one('SELECT * FROM moderation_records WHERE id=?', [t.record_id]),
    ctx.db.all('SELECT id, kind, url FROM appeal_evidence WHERE ticket_id=? ORDER BY created_at, id', [t.id]),
    ctx.db.all('SELECT id, author_type, author_name, body, created_at FROM appeal_messages WHERE ticket_id=? ORDER BY id', [t.id]),
    ctx.db.all('SELECT * FROM appeal_decisions WHERE ticket_id=? ORDER BY id DESC', [t.id]),
    ctx.db.all('SELECT * FROM appeal_assignments WHERE ticket_id=? ORDER BY id DESC LIMIT 5', [t.id]),
    ctx.db.all('SELECT * FROM appeal_audit_logs WHERE ticket_id=? ORDER BY id DESC LIMIT 100', [t.id]),
    full && !closed ? directory(ctx, 'moderator') : [],
  ]);
  const now = ctx.now();
  const live = record && record.status === 'active' && (record.expires_at == null || record.expires_at > now);
  const original = record ? `<dl class="facts"><div><dt>Action</dt><dd>${esc(CATEGORIES[t.category].label)} <a href="/modlogs/${esc(record.id)}">${esc(record.id.slice(0, 8))}</a></dd></div>
    <div><dt>Issued</dt><dd>${when(record.issued_at)}</dd></div><div><dt>Status now</dt><dd>${esc({ active: 'Active', expired: 'Expired', revoked: 'Lifted', pending: 'Pending', failed: 'Failed' }[statusOf(record, now)] ?? record.status)}</dd></div>
    ${record.action === 'warn' ? '' : `<div><dt>Length</dt><dd>${esc(durationText(record))}</dd></div>`}<div class="wide"><dt>Reason given</dt><dd class="prose">${esc(record.reason)}</dd></div></dl>` : '<p class="hint">The moderation record is no longer available.</p>';

  const thread = messages.length ? `<ol class="thread">${messages.map(m => `<li class="msg ${esc(m.author_type)}"><div class="who"><b>${m.author_type === 'user' ? esc(t.user_username) : esc(m.author_name)}</b><span>${when(m.created_at)}</span></div><div class="body">${esc(m.body)}</div></li>`).join('')}</ol>` : '<p class="hint">No messages yet.</p>';

  const claim = !t.assigned_to && !closed ? `<form method="post" action="${back(t)}/claim">${csrfField(c)}<button class="btn sm" type="submit">Claim ticket</button></form>` : '';
  const release = t.assigned_to && !closed && act ? `<form method="post" action="${back(t)}/release">${csrfField(c)}<button class="ghost sm" type="submit">Release</button></form>` : '';
  const reassign = full && !closed ? `<form class="inline" method="post" action="${back(t)}/reassign">${csrfField(c)}<select name="assignee" aria-label="Reassign to" required><option value="">Reassign to…</option>${people.map(x => `<option value="${esc(x.user_id)}">${esc(x.name)}</option>`).join('')}</select><button class="ghost sm" type="submit">Reassign</button></form>` : '';
  const close = act && !closed ? confirm(c, { id: 'close', open: 'Close ticket', title: 'Close this ticket?', text: 'The member can’t reply after it’s closed. The conversation is kept, and they’re told it’s closed.', action: `${back(t)}/close`, confirmLabel: 'Close ticket', danger: true, fields: `<label>Closing message <span class="hint">Optional. The member will see it.</span><textarea name="closing" maxlength="${MAX.closing}"></textarea></label>` }) : '';
  const reopen = full && closed ? confirm(c, { id: 'reopen', open: 'Reopen ticket', title: 'Reopen this ticket?', text: 'The conversation is restored, the member is told, and a new decision can be made. The earlier closure stays in the history.', action: `${back(t)}/reopen`, confirmLabel: 'Reopen' }) : '';

  const writer = act && !closed ? `<form class="stack wide" method="post" action="${back(t)}/message">${csrfField(c)}<label>Message to ${esc(t.user_username)}<textarea name="body" maxlength="${MAX.message}" required></textarea></label>
    <div><button class="btn sm" type="submit">Send message</button> <span class="hint">The member is notified here and by Discord DM. Messages can’t be edited or deleted.</span></div></form>`
    : !closed && !t.assigned_to ? '<p class="hint">Claim this ticket to message the member, decide it or close it.</p>' : '';

  const decided = decisions[0] && t.decision;
  const decision = act && !closed && !t.decision ? `<form class="stack wide panel" method="post" action="${back(t)}/decide">${csrfField(c)}<h3>Decision</h3>
    <label class="check"><input type="radio" name="decision" value="accepted" required> Accept the appeal</label>
    <label class="check"><input type="radio" name="decision" value="rejected"> Reject the appeal</label>
    <label>If accepted, outcome<select name="outcome"><option value="none">Accept without changing the record</option>${live ? `<option value="removed">${esc(CATEGORIES[t.category].label)} removed (the DevLounge bot lifts it)</option>` : ''}</select>
      ${live ? '' : '<span class="hint">The original action is no longer active, so there’s nothing to lift.</span>'}</label>
    <label>Explanation <span class="hint">Required when rejecting. The member sees this.</span><textarea name="explanation" maxlength="${MAX.explanation}"></textarea></label>
    ${live ? `<label class="check"><input type="checkbox" name="confirm_lift"> I confirm the DevLounge bot should lift this ${esc(lower(t.category))} now. Choosing “removed” without this does nothing.</label>` : ''}
    <label class="check"><input type="checkbox" name="close" checked> Close the ticket after deciding</label>
    <div><button class="btn sm" type="submit">Record decision</button></div></form>`
    : decided ? `<div class="panel"><h3>Decision: ${decisions[0].decision === 'accepted' ? 'Accepted' : 'Rejected'}</h3><p class="hint">${esc(decisions[0].decided_by_name)} · ${when(decisions[0].at)}${decisions[0].outcome === 'removed' ? ' · action lifted' : ''}</p>${decisions[0].explanation ? `<p class="prose">${esc(decisions[0].explanation)}</p>` : ''}</div>` : '';

  const history = decisions.length > (decided ? 1 : 0) ? `<details><summary>Earlier decisions</summary>${decisions.slice(decided ? 1 : 0).map(d => `<p class="hint">${esc(d.decision)} by ${esc(d.decided_by_name)} · ${when(d.at)}${d.explanation ? ` — ${esc(d.explanation)}` : ''}</p>`).join('')}</details>` : '';
  const trailHtml = `<details><summary>Audit trail (${trail.length})</summary><ul class="audit">${trail.map(a => `<li><span class="hint">${when(a.at)}</span> <b>${esc(a.actor_name)}</b> ${esc(a.action)}</li>`).join('')}</ul></details>`;

  const body = `<p class="crumb"><a href="/mod/appeals/${t.category}">${esc(CATEGORIES[t.category].label)} Appeals</a></p>
  <div class="head"><h2>${esc(t.id)}</h2>${statusPill(t.status)}</div>
  <div class="toolbar">${claim}${release}${reassign}${close}${reopen}</div>
  <div class="grid g2"><div class="panel"><h3>Member</h3><p><b>${esc(t.user_username)}</b><br><span class="hint">${esc(t.user_discord_id)}</span></p>
    <p class="hint">Assigned to: ${t.assigned_name ? esc(t.assigned_name) : 'nobody'}${t.claimed_at ? ` since ${when(t.claimed_at)}` : ''}</p>
    ${assignments.length ? `<details><summary>Assignment history</summary>${assignments.map(a => `<p class="hint">${esc(a.kind)}${a.assigned_name ? ` → ${esc(a.assigned_name)}` : ''} by ${esc(a.by_name)} · ${when(a.at)}</p>`).join('')}</details>` : ''}
    ${t.closed_at ? `<p class="hint">Last closed by ${esc(t.closed_by_name)} · ${when(t.closed_at)}${t.reopen_count ? ` · reopened ${t.reopen_count}×` : ''}</p>` : ''}</div>
  <div class="panel"><h3>Original action</h3>${original}</div></div>
  <div class="panel"><h3>Original appeal</h3><p class="hint">Sent ${when(t.created_at)}</p><p class="prose">${esc(t.reason)}</p>${t.context ? `<h3>Extra context</h3><p class="prose">${esc(t.context)}</p>` : ''}
    ${evidence.length ? `<h3>Evidence</h3><p class="hint">Submitted by the member. Open links with care.</p><ul class="evidence">${evidence.map(e => e.kind === 'link'
      ? `<li><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(e.url)}</a></li>`
      : `<li><a href="${back(t)}/evidence/${esc(e.id)}" target="_blank" rel="noopener"><img src="${back(t)}/evidence/${esc(e.id)}" alt="Evidence image" width="160" loading="lazy"></a></li>`).join('')}</ul>` : ''}</div>
  <h3 class="sub-h">Conversation</h3>${thread}${writer}${decision}${history}${trailHtml}`;
  return view(`Appeal ${t.id}`, `appeals-${t.category}`, body);
}

async function evidenceFile(c) {
  const got = await open(c);
  if (got.res) return got.res;
  const eid = String(c.params.eid);
  if (!RECORD_ID.test(eid)) return missing();
  const item = await c.ctx.db.one("SELECT data, mime_type FROM appeal_evidence WHERE id=? AND ticket_id=? AND kind='image'", [eid, got.t.id]);
  if (!item) return missing();
  return new Response(new Uint8Array(item.data), { headers: { ...PAGE_HEADERS, 'content-security-policy': "default-src 'none'; sandbox", 'content-type': item.mime_type, 'content-disposition': 'inline', 'cross-origin-resource-policy': 'same-origin' } });
}

// --- Actions -------------------------------------------------------------------------------------------------
const STALE = new UserError('This ticket changed while you were looking at it. Reload it and try again.');

async function claim(c) {
  const { ctx, p } = c, got = await open(c);
  if (got.res) return got.res;
  const t = got.t, now = ctx.now();
  if (t.assigned_to) throw new UserError(t.assigned_to === p.id ? 'You’ve already claimed this ticket.' : 'Someone else claimed this ticket first.');
  if (!(await change(ctx,
    ["UPDATE appeal_tickets SET assigned_to=?, assigned_name=?, claimed_at=?, status=CASE WHEN status='open' THEN 'claimed' ELSE status END, updated_at=? WHERE id=? AND assigned_to IS NULL AND status!='closed'", [p.id, p.name, now, now, t.id]],
    [['INSERT INTO appeal_assignments (ticket_id, kind, assigned_to, assigned_name, by_id, by_name, at) VALUES (?,?,?,?,?,?,?)', [t.id, 'claim', p.id, p.name, p.id, p.name, now]],
      audit(t.id, 'staff', me(p), 'ticket.claimed', null, now)]))) throw new UserError('Someone else claimed this ticket first, or it was closed.');
  return done(back(t), 'You claimed this ticket. It’s now private to you and senior moderators.');
}

async function release(c) {
  const { ctx, p } = c, got = await open(c, { act: true });
  if (got.res) return got.res;
  const t = got.t, now = ctx.now();
  if (!(await change(ctx,
    ["UPDATE appeal_tickets SET assigned_to=NULL, assigned_name=NULL, claimed_at=NULL, status=CASE WHEN status='claimed' THEN 'open' ELSE status END, updated_at=? WHERE id=? AND assigned_to IS ? AND status!='closed'", [now, t.id, t.assigned_to]],
    [['INSERT INTO appeal_assignments (ticket_id, kind, assigned_to, assigned_name, by_id, by_name, at) VALUES (?,?,?,?,?,?,?)', [t.id, 'release', null, null, p.id, p.name, now]],
      audit(t.id, 'staff', me(p), 'ticket.released', { from: t.assigned_to }, now)]))) throw STALE;
  return done(back(t), 'Ticket released. Other moderators can claim it.');
}

async function reassign(c) {
  const { ctx, p } = c, got = await open(c, { full: true });
  if (got.res) return got.res;
  const t = got.t, now = ctx.now(), to = String(c.form.get('assignee') ?? '').trim();
  const name = await memberOf(ctx, to, 'moderator'); // checked against Discord right now, not against a list
  if (!name) throw new UserError('That person isn’t a moderator right now.');
  if (t.assigned_to === to) throw new UserError(`${name} already has this ticket.`);
  if (!(await change(ctx,
    ["UPDATE appeal_tickets SET assigned_to=?, assigned_name=?, claimed_at=?, status=CASE WHEN status='open' THEN 'claimed' ELSE status END, updated_at=? WHERE id=? AND status!='closed' AND assigned_to IS ?", [to, name, now, now, t.id, t.assigned_to]],
    [['INSERT INTO appeal_assignments (ticket_id, kind, assigned_to, assigned_name, by_id, by_name, at) VALUES (?,?,?,?,?,?,?)', [t.id, 'reassign', to, name, p.id, p.name, now]],
      audit(t.id, 'staff', me(p), 'ticket.reassigned', { from: t.assigned_to, to }, now),
      ...(to !== p.id ? [staffNotice(to, t, 'appeal.assigned', `Appeal ${t.id} assigned to you`, `${p.name} assigned you this ticket.`, `r${now}`, now)] : [])]))) throw STALE;
  return done(back(t), `Reassigned to ${name}.`);
}

async function message(c) {
  const { ctx, p } = c, got = await open(c, { act: true });
  if (got.res) return got.res;
  const t = got.t, now = ctx.now(), body = text(c.form, 'body', 'Your message', { max: MAX.message });
  const full = appealsFull(p) ? 1 : 0;
  if (!(await change(ctx,
    ["UPDATE appeal_tickets SET status='awaiting_user', updated_at=? WHERE id=? AND status!='closed' AND (assigned_to IS ? OR ?=1)", [now, t.id, p.id, full]],
    [['INSERT INTO appeal_messages (ticket_id, author_type, author_id, author_name, body, created_at) VALUES (?,?,?,?,?,?)', [t.id, 'staff', p.id, p.name, body, now]],
      audit(t.id, 'staff', me(p), 'message.staff', { length: body.length }, now),
      userNotice(t, 'appeal.reply', 'A moderator replied to your appeal', 'There’s a new message on your appeal.', `m${randomId(6)}`, now)]))) throw new UserError('This ticket is closed or was reassigned, so the message wasn’t sent.');
  await deliverDms(ctx, t.id);
  return done(back(t), 'Message sent.');
}

async function close(c) {
  const { ctx, p } = c, got = await open(c, { act: true });
  if (got.res) return got.res;
  const t = got.t, now = ctx.now(), closing = text(c.form, 'closing', 'Closing message', { max: MAX.closing, optional: true });
  const full = appealsFull(p) ? 1 : 0;
  if (!(await change(ctx,
    ["UPDATE appeal_tickets SET status='closed', closed_by=?, closed_by_name=?, closed_at=?, close_message=?, updated_at=? WHERE id=? AND status!='closed' AND (assigned_to IS ? OR ?=1)", [p.id, p.name, now, closing || null, now, t.id, p.id, full]],
    [['INSERT INTO appeal_messages (ticket_id, author_type, author_id, author_name, body, created_at) VALUES (?,?,?,?,?,?)', [t.id, 'system', null, 'DevLounge', `This ticket was closed.${closing ? `\n\n${closing}` : ''}`, now]],
      audit(t.id, 'staff', me(p), 'ticket.closed', { message: !!closing }, now),
      userNotice(t, 'appeal.closed', 'Your appeal ticket was closed', closing ? 'A moderator closed your ticket and left a message.' : 'A moderator closed your ticket.', `c${now}`, now)]))) throw STALE;
  await deliverDms(ctx, t.id);
  return done(back(t), 'Ticket closed.');
}

async function reopen(c) {
  const { ctx, p } = c, got = await open(c, { full: true });
  if (got.res) return got.res;
  const t = got.t, now = ctx.now();
  if (!(await change(ctx,
    ["UPDATE appeal_tickets SET status=CASE WHEN assigned_to IS NULL THEN 'open' ELSE 'claimed' END, reopened_by=?, reopened_by_name=?, reopened_at=?, reopen_count=reopen_count+1, decision=NULL, decided_at=NULL, updated_at=? WHERE id=? AND status='closed'", [p.id, p.name, now, now, t.id]],
    [['INSERT INTO appeal_messages (ticket_id, author_type, author_id, author_name, body, created_at) VALUES (?,?,?,?,?,?)', [t.id, 'system', null, 'DevLounge', 'This ticket was reopened by the moderation team.', now]],
      audit(t.id, 'staff', me(p), 'ticket.reopened', { previousClosedBy: t.closed_by, previousClosedAt: t.closed_at }, now),
      userNotice(t, 'appeal.reopened', 'Your appeal ticket was reopened', 'A moderator reopened your ticket. You can reply again.', `o${now}`, now),
      ...(t.assigned_to && t.assigned_to !== p.id ? [staffNotice(t.assigned_to, t, 'appeal.reopened', `Appeal ${t.id} reopened`, `${p.name} reopened a ticket assigned to you.`, `o${now}`, now)] : [])]))) throw STALE;
  await deliverDms(ctx, t.id);
  return done(back(t), 'Ticket reopened.');
}

async function decide(c) {
  const { ctx, p, form: f } = c, got = await open(c, { act: true });
  if (got.res) return got.res;
  const t = got.t, now = ctx.now(), full = appealsFull(p) ? 1 : 0;
  const decision = String(f.get('decision') ?? '');
  if (!['accepted', 'rejected'].includes(decision)) throw new UserError('Choose whether to accept or reject the appeal.');
  if (t.status === 'closed') throw new UserError('This ticket is closed. A senior moderator can reopen it.');
  if (t.decision) throw new UserError('A decision has already been recorded for this ticket.');
  const explanation = text(f, 'explanation', 'An explanation', { max: MAX.explanation, optional: decision === 'accepted' });
  const outcome = decision === 'accepted' && f.get('outcome') === 'removed' ? 'removed' : 'none';
  const closeAfter = f.get('close') === 'on';

  let lifted = false;
  if (outcome === 'removed') {
    // Lifting an action is a moderation action in its own right: it needs a moderation rank and an explicit tick.
    if (!moderationRank(p)) throw new UserError('Your role can’t lift moderation actions. Accept without changing the record, or ask a moderator with that permission.');
    if (f.get('confirm_lift') !== 'on') throw new UserError('Tick the confirmation box to let the DevLounge bot lift the action.');
    if (!botConfigured(ctx)) throw new UserError('The dashboard isn’t connected to the DevLounge bot yet, so the action can’t be lifted.');
    const record = await ctx.db.one('SELECT id, action, status, expires_at FROM moderation_records WHERE id=?', [t.record_id]);
    if (!record || statusOf(record, now) !== 'active') throw new UserError('The original action is no longer active, so there is nothing to lift. Accept without changing the record.');
    // The DevLounge bot does the lifting (unban, unmute, withdraw). The original record is kept and marked lifted.
    await bot(c, { kind: 'edit', action: record.action, modlogId: record.id, revoke: true, editReason: `Appeal ${t.id} accepted` });
    lifted = true;
  }

  const label = lower(t.category);
  const summary = decision === 'accepted'
    ? (lifted ? `Your appeal was accepted and your ${label} has been removed.` : 'Your appeal was accepted.')
    : 'Your appeal was rejected. The original action stands.';
  const lock = closeAfter
    ? ["UPDATE appeal_tickets SET decision=?, decided_at=?, status='closed', closed_by=?, closed_by_name=?, closed_at=?, close_message=NULL, updated_at=? WHERE id=? AND status!='closed' AND decision IS NULL AND (assigned_to IS ? OR ?=1)", [decision, now, p.id, p.name, now, now, t.id, p.id, full]]
    : ["UPDATE appeal_tickets SET decision=?, decided_at=?, status='awaiting_user', updated_at=? WHERE id=? AND status!='closed' AND decision IS NULL AND (assigned_to IS ? OR ?=1)", [decision, now, now, t.id, p.id, full]];
  const applied = await change(ctx, lock, [
    ['INSERT INTO appeal_decisions (ticket_id, decision, outcome, explanation, decided_by, decided_by_name, at) VALUES (?,?,?,?,?,?,?)', [t.id, decision, outcome, explanation, p.id, p.name, now]],
    ['INSERT INTO appeal_messages (ticket_id, author_type, author_id, author_name, body, created_at) VALUES (?,?,?,?,?,?)', [t.id, 'system', null, 'DevLounge', `${summary}${explanation ? `\n\n${explanation}` : ''}`, now]],
    audit(t.id, 'staff', me(p), `decision.${decision}`, { outcome, lifted, closed: closeAfter }, now),
    userNotice(t, 'appeal.decision', decision === 'accepted' ? 'Your appeal was accepted' : 'Your appeal was rejected', summary, `d${now}`, now),
  ]);
  if (!applied) throw new UserError(lifted ? 'The action was lifted, but the ticket changed before the decision could be saved. Reload the ticket and record the decision again.' : STALE.message);
  await deliverDms(ctx, t.id);
  return done(back(t), lifted ? `Decision recorded and the ${label} was lifted.` : 'Decision recorded.');
}

const access = { can: appealsAccess };
export const routes = [
  ['GET', '/mod/appeals', access, () => new Response(null, { status: 303, headers: { location: '/mod/appeals/ban', 'cache-control': 'no-store' } })],
  ['GET', '/mod/appeals/:cat', access, list],
  ['GET', '/mod/appeals/t/:id', access, ticket],
  ['GET', '/mod/appeals/t/:id/evidence/:eid', access, evidenceFile],
  ['POST', '/mod/appeals/t/:id/claim', access, claim],
  ['POST', '/mod/appeals/t/:id/release', access, release],
  ['POST', '/mod/appeals/t/:id/reassign', access, reassign],
  ['POST', '/mod/appeals/t/:id/message', access, message],
  ['POST', '/mod/appeals/t/:id/close', access, close],
  ['POST', '/mod/appeals/t/:id/reopen', access, reopen],
  ['POST', '/mod/appeals/t/:id/decide', access, decide],
];
