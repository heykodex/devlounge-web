/** Event Team: proposing, approving, running and concluding events, and the calendar that shows them. */
import { esc } from './web.mjs';
import { canView, canWork, canAssign, canApprove } from './staff-permissions.mjs';
import { auditStmt, notifyStmt, lastId, withId, directory, memberOf, today } from './staff-data.mjs';
import { view, done, forbidden, missing, text, date, url, intParam, UserError, THREAD_URL } from './staff-kit.mjs';
import { empty, pill, when, day, csrfField, confirm } from './staff-ui.mjs';

export const STATUS = {
  pending: ['Awaiting approval', 'warn'], approved: ['Approved', 'ok'], denied: ['Denied', 'bad'],
  under_execution: ['Under execution', 'blue'], concluded: ['Concluded', ''],
};
const TABS = [['under_execution', 'Under execution'], ['approved', 'Approved'], ['pending', 'Awaiting approval'], ['denied', 'Denied'], ['concluded', 'Concluded']];
const statusPill = s => pill(STATUS[s][0], STATUS[s][1]);
const mayWork = p => canWork(p, 'event');
const mayView = p => canView(p, 'event');
const nice = d => (d ? esc(new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })) : '—');

// --- Lists ----------------------------------------------------------------------------------------------------
async function events(c) {
  const tab = TABS.find(([k]) => k === c.url.searchParams.get('tab'))?.[0] ?? 'under_execution';
  const rows = await c.ctx.db.all('SELECT * FROM events WHERE status=? ORDER BY proposed_date DESC, id DESC LIMIT 100', [tab]);
  const assigned = await c.ctx.db.all('SELECT event_id, staff_name FROM event_assignments');
  const names = id => [...new Set(assigned.filter(a => a.event_id === id).map(a => a.staff_name))].join(', ');
  const body = `<h2>Events</h2><p class="sub">Ideas move from proposal, to approval, to execution, to the logs. Nothing is ever deleted.</p>
  <div class="bar-actions">${mayWork(c.p) ? '<a class="btn sm" href="/event/events/new">Propose an event</a>' : ''}</div>
  <nav class="tabs" aria-label="Event status">${TABS.map(([k, l]) => `<a href="/event/events?tab=${k}"${k === tab ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
  ${rows.length ? `<div class="panel flush"><ul class="list">${rows.map(e => `<li><a class="row" href="/event/events/${e.id}"><span><span class="t">${esc(e.name)}</span><br><span class="m">By ${esc(e.organizer_name)} · proposed for ${nice(e.proposed_date)}${names(e.id) ? ` · ${esc(names(e.id))}` : ''}${e.opens_at ? ` · ${nice(e.opens_at)} to ${nice(e.concludes_at)}` : ''}</span></span><span class="r">${statusPill(e.status)}</span></a></li>`).join('')}</ul></div>`
    : empty('calendar', `No ${STATUS[tab][0].toLowerCase()} events`, { pending: 'Proposed events waiting for a decision show up here.', approved: 'Approved events that still need a schedule show up here.', denied: 'Denied proposals are kept here, with the reason.', under_execution: 'Events that are being run right now show up here.', concluded: 'Finished events are logged here.' }[tab])}`;
  return view('Events', 'events', body);
}

// --- Proposing ------------------------------------------------------------------------------------------------
const proposeForm = c => view('Propose an event', 'events', `<p class="hint"><a href="/event/events">← Events</a></p><h2>Propose an event</h2>
  <p class="sub">Proposals go to a Senior or Head Event Team member for a decision. They’re never approved automatically.</p>
  <form class="stack panel" method="post" action="/event/events/new">${csrfField(c)}
  <label>Event name<input type="text" name="name" maxlength="100" required></label>
  <label>Description<textarea name="description" maxlength="3000" required></textarea></label>
  <label>Proposed date<input type="date" name="proposed_date" required></label>
  <label>Event Ideas thread <small>Link to the thread where this idea was discussed on Discord</small><input type="url" name="thread_url" placeholder="https://discord.com/channels/…" required></label>
  <label>Extra context <small>Optional</small><textarea name="context" maxlength="2000"></textarea></label>
  <div><button class="btn sm" type="submit">Send for approval</button></div></form>`);

async function propose(c) {
  const { ctx, p, form } = c, now = ctx.now();
  const name = text(form, 'name', 'Event name', { max: 100 }), description = text(form, 'description', 'Description', { max: 3000 });
  const proposed = date(form, 'proposed_date', 'Proposed date');
  if (proposed < today(ctx)) throw new UserError('The proposed date can’t be in the past.');
  const thread = url(form, 'thread_url', 'The Event Ideas thread', { pattern: THREAD_URL });
  const context = text(form, 'context', 'Context', { max: 2000, optional: true });
  const E = lastId('events');
  const [created] = await ctx.db.batch([
    ['INSERT INTO events (name, description, organizer_id, organizer_name, proposed_date, thread_url, context, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', [name, description, p.id, p.name, proposed, thread, context, now, now]],
    [`INSERT INTO event_submissions (event_id, submitted_by, submitted_by_name, submitted_at) VALUES (${E.sql},?,?,?)`, [p.id, p.name, now]],
    auditStmt(p, 'event.propose', 'event', E, null, { name, proposed, thread }, now),
  ]);
  return done(`/event/events/${Number(created.lastInsertRowid)}`, 'Sent for approval.');
}

// --- Deciding -------------------------------------------------------------------------------------------------
/** Shared by the event page and the Approval page. */
export async function decideEvent(c, id, decision) {
  const { ctx, p, form } = c, now = ctx.now();
  if (!canApprove(p, 'event')) throw new UserError('Only Senior and Head Event Team members can decide on events.');
  const e = id && await ctx.db.one('SELECT * FROM events WHERE id=?', [id]);
  if (!e) return missing();
  if (e.status !== 'pending') throw new UserError('This proposal has already been decided.');
  if (e.organizer_id === p.id) throw new UserError('You can’t decide on your own proposal.');
  const reason = text(form, 'reason', 'The reason', { max: 1000, optional: decision === 'approved' });
  const next = decision === 'approved' ? 'approved' : 'denied';
  const res = await ctx.db.exec("UPDATE events SET status=?, updated_at=? WHERE id=? AND status='pending'", [next, now, id]);
  if (!res.rowsAffected) throw new UserError('This proposal has already been decided.');
  await ctx.db.batch([
    ['UPDATE event_submissions SET decision=?, reviewed_by=?, reviewed_by_name=?, reviewed_at=?, reason=? WHERE event_id=? AND decision IS NULL', [decision, p.id, p.name, now, reason, id]],
    auditStmt(p, `event.${decision === 'approved' ? 'approve' : 'deny'}`, 'event', id, { status: 'pending' }, { status: next, reason }, now),
    notifyStmt(e.organizer_id, `event-${next}`, decision === 'approved' ? 'Your event idea was approved' : 'Your event idea was denied',
      decision === 'approved' ? `“${e.name}” was approved by ${p.name}. It’s ready to be scheduled.` : `“${e.name}” was denied by ${p.name}: ${reason}`, `/event/events/${id}`, `event-${next}:${id}`, now),
  ]);
  return done(String(form.get('return') ?? '').startsWith('/event/') ? String(form.get('return')) : `/event/events/${id}`, decision === 'approved' ? 'Event approved.' : 'Event denied.');
}

// --- One event ------------------------------------------------------------------------------------------------
async function detail(c) {
  const { ctx, p } = c, id = intParam(c.params.id);
  const e = id && await ctx.db.one('SELECT * FROM events WHERE id=?', [id]);
  if (!e) return missing();
  const [assigned, decisions, log, people] = await Promise.all([
    ctx.db.all('SELECT * FROM event_assignments WHERE event_id=? ORDER BY id', [id]),
    ctx.db.all('SELECT * FROM event_submissions WHERE event_id=? ORDER BY id', [id]),
    ctx.db.one('SELECT * FROM event_logs WHERE event_id=?', [id]),
    canAssign(p, 'event') ? directory(ctx, 'event') : [],
  ]);
  const senior = canAssign(p, 'event'), approver = canApprove(p, 'event') && e.organizer_id !== p.id;
  const decide = e.status === 'pending' && approver ? `<div class="bar-actions">
    ${confirm(c, { id: 'approve', open: 'Approve', title: 'Approve this event?', text: `“${e.name}” becomes eligible for scheduling. The organizer is notified.`, action: `/event/events/${id}/approve`, confirmLabel: 'Approve' })}
    ${confirm(c, { id: 'deny', open: 'Deny', title: 'Deny this event?', text: 'The organizer is told why. The proposal stays on record.', action: `/event/events/${id}/deny`, confirmLabel: 'Deny', danger: true, button: 'ghost sm', fields: '<label>Reason<textarea name="reason" maxlength="1000" required></textarea></label>' })}</div>`
    : e.status === 'pending' && e.organizer_id === p.id ? '<p class="hint">You proposed this, so someone else has to decide on it.</p>' : '';
  const run = senior && ['approved', 'under_execution'].includes(e.status) ? `
    <h3 class="sub-h">${e.status === 'approved' ? 'Schedule this event' : 'Execution details'}</h3>
    <form class="stack panel" method="post" action="/event/events/${id}/schedule">${csrfField(c)}
      <div class="grid g2"><label>Opens<input type="date" name="opens_at" value="${esc(e.opens_at ?? '')}" required></label><label>Concludes<input type="date" name="concludes_at" value="${esc(e.concludes_at ?? '')}" required></label></div>
      <label>Notes for the team <small>Optional</small><textarea name="execution_notes" maxlength="3000">${esc(e.execution_notes)}</textarea></label>
      <div><button class="btn sm" type="submit">${e.status === 'approved' ? 'Start execution' : 'Save changes'}</button></div></form>
    <h3 class="sub-h">Assign staff</h3>
    <form class="stack panel" method="post" action="/event/events/${id}/assign">${csrfField(c)}
      <label>Staff member<select name="staff" required><option value="">Choose someone…</option>${people.map(u => `<option value="${esc(u.user_id)}">${esc(u.name)}</option>`).join('')}</select></label>
      <label>Responsibility<input type="text" name="responsibility" maxlength="200" required placeholder="For example: runs the Discord announcements"></label>
      <div><button class="btn sm" type="submit">Assign</button></div></form>` : '';
  const conclude = senior && e.status === 'under_execution' ? `<div class="bar-actions">${confirm(c, { id: 'conclude', open: 'Conclude event', title: 'Conclude this event?', text: 'It moves to Concluded and is logged. It can’t be reopened.', action: `/event/events/${id}/conclude`, confirmLabel: 'Conclude', fields: '<label>Summary <small>Optional</small><textarea name="summary" maxlength="2000"></textarea></label>' })}</div>` : '';
  const body = `<p class="hint"><a href="/event/events?tab=${e.status}">← Events</a></p><h2>${esc(e.name)}</h2><p class="sub">${statusPill(e.status)}</p>
  <div class="panel"><dl class="facts"><dt>Description</dt><dd>${esc(e.description).replace(/\n/g, '<br>')}</dd><dt>Organizer</dt><dd>${esc(e.organizer_name)}</dd>
    <dt>Proposed date</dt><dd>${nice(e.proposed_date)}</dd><dt>Opens</dt><dd>${nice(e.opens_at)}</dd><dt>Concludes</dt><dd>${nice(e.concludes_at)}</dd>
    <dt>Idea thread</dt><dd><a href="${esc(e.thread_url)}" target="_blank" rel="noopener noreferrer">${esc(e.thread_url)}</a></dd>
    ${e.context ? `<dt>Context</dt><dd>${esc(e.context).replace(/\n/g, '<br>')}</dd>` : ''}${e.execution_notes ? `<dt>Team notes</dt><dd>${esc(e.execution_notes).replace(/\n/g, '<br>')}</dd>` : ''}
    <dt>Assigned staff</dt><dd>${assigned.length ? assigned.map(a => `${esc(a.staff_name)}: ${esc(a.responsibility)}`).join('<br>') : 'No one yet'}</dd>
    ${log ? `<dt>Concluded</dt><dd>${when(log.concluded_at)} by ${esc(log.concluded_by_name)}${log.summary ? `<br>${esc(log.summary).replace(/\n/g, '<br>')}` : ''}</dd>` : ''}</dl></div>
  ${decide}${run}${conclude}
  <h3 class="sub-h">History</h3><ol class="timeline">${decisions.map(s => `<li><span class="when">${when(s.submitted_at)}</span><br>Proposed by ${esc(s.submitted_by_name)}</li>${s.decision ? `<li><span class="when">${when(s.reviewed_at)}</span><br>${s.decision === 'approved' ? 'Approved' : 'Denied'} by ${esc(s.reviewed_by_name)}${s.reason ? `<br><span class="hint">${esc(s.reason)}</span>` : ''}</li>` : ''}`).join('')}</ol>`;
  return view(e.name, 'events', body);
}

async function schedule(c) {
  const { ctx, p, form } = c, id = intParam(c.params.id), now = ctx.now();
  const e = id && await ctx.db.one('SELECT * FROM events WHERE id=?', [id]);
  if (!e) return missing();
  if (!['approved', 'under_execution'].includes(e.status)) throw new UserError('Only approved events can be scheduled.');
  const opens = date(form, 'opens_at', 'The opening date'), closes = date(form, 'concludes_at', 'The concluding date');
  if (closes < opens) throw new UserError('The event can’t conclude before it opens.');
  const notes = text(form, 'execution_notes', 'Notes', { max: 3000, optional: true });
  const res = await ctx.db.exec("UPDATE events SET status='under_execution', opens_at=?, concludes_at=?, execution_notes=?, updated_at=? WHERE id=? AND status IN ('approved','under_execution')", [opens, closes, notes, now, id]);
  if (!res.rowsAffected) throw new UserError('This event can’t be scheduled right now.');
  const changed = e.opens_at !== opens || e.concludes_at !== closes;
  const people = await ctx.db.all('SELECT DISTINCT staff_id FROM event_assignments WHERE event_id=?', [id]);
  await ctx.db.batch([
    auditStmt(p, e.status === 'approved' ? 'event.start' : 'event.reschedule', 'event', id, { status: e.status, opens: e.opens_at, closes: e.concludes_at }, { status: 'under_execution', opens, closes }, now),
    ...(e.status === 'under_execution' && changed ? people.map(a => notifyStmt(a.staff_id, 'event-changed', 'An event you’re assigned to changed', `“${e.name}” now runs ${opens} to ${closes}.`, `/event/events/${id}`, `event-changed:${id}:${opens}:${closes}:${a.staff_id}`, now)) : []),
  ]);
  return done(`/event/events/${id}`, e.status === 'approved' ? 'Event scheduled and under execution.' : 'Event updated.');
}

async function assign(c) {
  const { ctx, p, form } = c, id = intParam(c.params.id), now = ctx.now();
  const e = id && await ctx.db.one('SELECT * FROM events WHERE id=?', [id]);
  if (!e) return missing();
  if (!['approved', 'under_execution'].includes(e.status)) throw new UserError('Staff can only be assigned to approved or running events.');
  const staff = String(form.get('staff') ?? ''), responsibility = text(form, 'responsibility', 'The responsibility', { max: 200 });
  const name = await memberOf(ctx, staff, 'event');
  if (!name) throw new UserError('That person isn’t in the Event Team.');
  await ctx.db.batch([
    ['INSERT INTO event_assignments (event_id, staff_id, staff_name, responsibility, assigned_by, assigned_by_name, assigned_at) VALUES (?,?,?,?,?,?,?)', [id, staff, name, responsibility, p.id, p.name, now]],
    auditStmt(p, 'event.assign', 'event', id, null, { staff, responsibility }, now),
    notifyStmt(staff, 'event-assigned', 'You were assigned to an event', `${p.name} assigned you to “${e.name}”: ${responsibility}`, `/event/events/${id}`, `event-assigned:${id}:${staff}:${responsibility}`, now),
  ]);
  return done(`/event/events/${id}`, `${name} assigned.`);
}

async function conclude(c) {
  const { ctx, p, form } = c, id = intParam(c.params.id), now = ctx.now();
  const e = id && await ctx.db.one('SELECT * FROM events WHERE id=?', [id]);
  if (!e) return missing();
  const summary = text(form, 'summary', 'Summary', { max: 2000, optional: true });
  const res = await ctx.db.exec("UPDATE events SET status='concluded', updated_at=? WHERE id=? AND status='under_execution'", [now, id]);
  if (!res.rowsAffected) throw new UserError('Only events that are under execution can be concluded.');
  await ctx.db.batch([
    ['INSERT INTO event_logs (event_id, concluded_by, concluded_by_name, concluded_at, summary) VALUES (?,?,?,?,?)', [id, p.id, p.name, now, summary]],
    auditStmt(p, 'event.conclude', 'event', id, { status: 'under_execution' }, { status: 'concluded', summary }, now),
  ]);
  return done(`/event/events/${id}`, 'Event concluded and logged.');
}

// --- Calendar -------------------------------------------------------------------------------------------------
async function calendar(c) {
  const { ctx } = c, now = new Date(ctx.now() * 1000), todayStr = today(ctx);
  const raw = c.url.searchParams.get('month') ?? '';
  const [y, m] = /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw.split('-').map(Number) : [now.getUTCFullYear(), now.getUTCMonth() + 1];
  const first = new Date(Date.UTC(y, m - 1, 1)), dim = new Date(Date.UTC(y, m, 0)).getUTCDate(), lead = (first.getUTCDay() + 6) % 7;
  const pad = n => String(n).padStart(2, '0'), key = n => `${y}-${pad(m)}-${pad(n)}`;
  const from = key(1), to = key(dim);
  const [evs, qs, assigned] = await Promise.all([
    ctx.db.all("SELECT id, name, status, proposed_date, opens_at, concludes_at FROM events WHERE status IN ('pending','approved','under_execution','concluded') AND ((opens_at IS NOT NULL AND opens_at<=? AND concludes_at>=?) OR (opens_at IS NULL AND proposed_date BETWEEN ? AND ?))", [to, from, from, to]),
    ctx.db.all("SELECT id, question, status, scheduled_for FROM qotds WHERE status IN ('scheduled','completed') AND scheduled_for BETWEEN ? AND ?", [from, to]),
    ctx.db.all('SELECT event_id, staff_name, responsibility FROM event_assignments'),
  ]);
  const items = {};
  const put = (d, html) => { (items[d] ??= []).push(html); };
  for (const e of evs) {
    const start = e.opens_at ?? e.proposed_date, end = e.concludes_at ?? e.proposed_date;
    const who = assigned.filter(a => a.event_id === e.id).map(a => `${a.staff_name}: ${a.responsibility}`).join('; ');
    for (let n = 1; n <= dim; n++) if (key(n) >= start && key(n) <= end) put(key(n), `<a class="ev${e.status === 'under_execution' ? ' exec' : ''}" href="/event/events/${e.id}" title="${esc(`${e.name} (${STATUS[e.status][0]})${who ? ` · ${who}` : ''}`)}">${esc(e.name)}</a>`);
  }
  for (const q of qs) put(q.scheduled_for, `<a class="ev q" href="/event/qotds/${q.id}" title="QOTD">QOTD: ${esc(q.question.slice(0, 40))}</a>`);
  const link = (yy, mm) => `/event/calendar?month=${yy}-${pad(mm)}`;
  const prev = m === 1 ? link(y - 1, 12) : link(y, m - 1), next = m === 12 ? link(y + 1, 1) : link(y, m + 1);
  const cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(n => `<div class="dow">${n}</div>`);
  for (let i = 0; i < lead; i++) cells.push('<div class="off"></div>');
  for (let n = 1; n <= dim; n++) cells.push(`<div class="${key(n) === todayStr ? 'today' : ''}"><b>${n}</b>${(items[key(n)] ?? []).join('')}</div>`);
  const body = `<h2>Event Calendar</h2><p class="sub">Events, their statuses and scheduled QOTDs. Blue is planned or approved, amber is under execution, purple is a QOTD.</p>
  <div class="bar-actions"><a class="ghost sm" href="${prev}" aria-label="Previous month">← Previous</a><strong>${first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</strong><a class="ghost sm" href="${next}">Next →</a><a class="ghost sm" href="/event/calendar">Today</a></div>
  <div class="cal" role="grid">${cells.join('')}</div>`;
  return view('Event Calendar', 'calendar', body);
}

export const routes = [
  ['GET', '/event/calendar', { can: mayView }, calendar],
  ['GET', '/event/events', { can: mayView }, events],
  ['GET', '/event/events/new', { can: mayWork }, proposeForm],
  ['POST', '/event/events/new', { can: mayWork }, propose],
  ['GET', '/event/events/:id', { can: mayView }, detail],
  ['POST', '/event/events/:id/approve', { can: p => canApprove(p, 'event') }, c => decideEvent(c, intParam(c.params.id), 'approved')],
  ['POST', '/event/events/:id/deny', { can: p => canApprove(p, 'event') }, c => decideEvent(c, intParam(c.params.id), 'denied')],
  ['POST', '/event/events/:id/schedule', { can: p => canAssign(p, 'event') }, schedule],
  ['POST', '/event/events/:id/assign', { can: p => canAssign(p, 'event') }, assign],
  ['POST', '/event/events/:id/conclude', { can: p => canAssign(p, 'event') }, conclude],
];
