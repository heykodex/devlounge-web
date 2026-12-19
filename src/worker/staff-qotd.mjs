/** QOTDs: Draft, Submitted (awaiting approval), Approved, Scheduled, Completed. Nothing is deleted. */
import { esc } from './web.mjs';
import { canView, canWork, canAssign, canApprove, isAdmin } from './staff-permissions.mjs';
import { auditStmt, notifyStmt, lastId, withId, today, memberOf } from './staff-data.mjs';
import { view, done, missing, text, date, intParam, UserError } from './staff-kit.mjs';
import { empty, pill, when, csrfField, confirm } from './staff-ui.mjs';

const STATUS = { draft: ['Draft', ''], submitted: ['Awaiting approval', 'warn'], approved: ['Approved', 'ok'], denied: ['Denied', 'bad'], scheduled: ['Scheduled', 'blue'], completed: ['Completed', ''] };
const TABS = [['mine', 'My QOTDs'], ['submitted', 'Awaiting approval'], ['approved', 'Approved'], ['scheduled', 'Scheduled'], ['completed', 'Completed'], ['denied', 'Denied']];
const mayView = p => canView(p, 'event'), mayWork = p => canWork(p, 'event');
const nice = d => (d ? esc(new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })) : '—');
const mine = (p, q) => q.author_id === p.id;
const mayEdit = (p, q) => mine(p, q) && ['draft', 'denied'].includes(q.status);
const maySchedule = (p, q) => q.status === 'approved' && (mine(p, q) || canAssign(p, 'event') || isAdmin(p));

async function list(c) {
  const { ctx, p } = c, tab = TABS.find(([k]) => k === c.url.searchParams.get('tab'))?.[0] ?? 'mine';
  const rows = tab === 'mine'
    ? await ctx.db.all('SELECT * FROM qotds WHERE author_id=? ORDER BY id DESC LIMIT 100', [p.id])
    : await ctx.db.all(`SELECT * FROM qotds WHERE status=? ORDER BY ${['scheduled', 'completed'].includes(tab) ? 'scheduled_for' : 'id'} DESC LIMIT 100`, [tab]);
  const body = `<h2>QOTDs</h2><p class="sub">Questions of the day. Write one, send it for approval, then schedule it for a day.</p>
  <div class="bar-actions">${mayWork(p) ? '<a class="btn sm" href="/event/qotds/new">Write a QOTD</a>' : ''}</div>
  <nav class="tabs" aria-label="QOTD status">${TABS.map(([k, l]) => `<a href="/event/qotds?tab=${k}"${k === tab ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
  ${rows.length ? `<div class="panel flush"><ul class="list">${rows.map(q => `<li><a class="row" href="/event/qotds/${q.id}"><span><span class="t">${esc(q.question)}</span><br><span class="m">By ${esc(q.author_name)}${q.tag ? ` · ${esc(q.tag)}` : ''}${q.scheduled_for ? ` · ${nice(q.scheduled_for)}` : ''}</span></span>
    <span class="r">${pill(STATUS[q.status][0], STATUS[q.status][1])}${q.status === 'approved' ? ` ${pill('Needs scheduling', 'warn')}` : ''}</span></a></li>`).join('')}</ul></div>`
    : empty('inbox', tab === 'mine' ? 'You haven’t written a QOTD yet' : `No ${STATUS[tab][0].toLowerCase()} QOTDs`, 'QOTDs show up here as they move through the process.')}`;
  return view('QOTDs', 'qotds', body);
}

const editor = (c, q) => view(q ? 'Edit QOTD' : 'Write a QOTD', 'qotds', `<p class="hint"><a href="/event/qotds">← QOTDs</a></p><h2>${q ? 'Edit your QOTD' : 'Write a QOTD'}</h2>
  <form class="stack panel" method="post" action="${q ? `/event/qotds/${q.id}/edit` : '/event/qotds/new'}">${csrfField(c)}
  <label>Question<textarea name="question" maxlength="300" required>${esc(q?.question ?? '')}</textarea></label>
  <label>Tag <small>Optional, for example “gaming” or “community”</small><input type="text" name="tag" maxlength="30" value="${esc(q?.tag ?? '')}"></label>
  <div class="bar-actions"><button class="btn sm" type="submit" name="then" value="save">Save draft</button><button class="ghost sm" type="submit" name="then" value="submit">Save and send for approval</button></div></form>`);

async function save(c, existing) {
  const { ctx, p, form } = c, now = ctx.now();
  const question = text(form, 'question', 'The question', { max: 300 }), tag = text(form, 'tag', 'The tag', { max: 30, optional: true });
  let id = existing?.id;
  if (existing) {
    if (!mayEdit(p, existing)) throw new UserError('You can only edit your own drafts and denied QOTDs.');
    const res = await ctx.db.exec("UPDATE qotds SET question=?, tag=?, status='draft', updated_at=? WHERE id=? AND status IN ('draft','denied')", [question, tag, now, id]);
    if (!res.rowsAffected) throw new UserError('This QOTD can no longer be edited.');
    await ctx.db.batch([auditStmt(p, 'qotd.edit', 'qotd', id, { question: existing.question, tag: existing.tag }, { question, tag }, now)]);
  } else {
    const [r] = await ctx.db.batch([
      ['INSERT INTO qotds (question, tag, author_id, author_name, created_at, updated_at) VALUES (?,?,?,?,?,?)', [question, tag, p.id, p.name, now, now]],
      auditStmt(p, 'qotd.create', 'qotd', lastId('qotds'), null, { question, tag }, now),
    ]);
    id = Number(r.lastInsertRowid);
  }
  if (form.get('then') === 'submit') { await submit(c, id); return done(`/event/qotds/${id}`, 'Sent for approval.'); }
  return done(`/event/qotds/${id}`, 'Draft saved.');
}

async function submit(c, id) {
  const { ctx, p } = c, now = ctx.now();
  const q = await ctx.db.one('SELECT * FROM qotds WHERE id=?', [id]);
  if (!q || !mine(p, q)) throw new UserError('You can only submit your own QOTDs.');
  const res = await ctx.db.exec("UPDATE qotds SET status='submitted', updated_at=? WHERE id=? AND status IN ('draft','denied')", [now, id]);
  if (!res.rowsAffected) throw new UserError('This QOTD has already been submitted.');
  await ctx.db.batch([
    ['INSERT INTO qotd_approvals (qotd_id, action, actor_id, actor_name, at) VALUES (?,?,?,?,?)', [id, 'submitted', p.id, p.name, now]],
    auditStmt(p, 'qotd.submit', 'qotd', id, { status: q.status }, { status: 'submitted' }, now),
  ]);
}

async function detail(c) {
  const { ctx, p } = c, id = intParam(c.params.id);
  const q = id && await ctx.db.one('SELECT * FROM qotds WHERE id=?', [id]);
  if (!q) return missing();
  const history = await ctx.db.all('SELECT * FROM qotd_approvals WHERE qotd_id=? ORDER BY id', [id]);
  const approver = canApprove(p, 'event') && !mine(p, q);
  const actions = [
    mayEdit(p, q) && `<a class="btn sm" href="/event/qotds/${id}/edit">Edit</a>`,
    mine(p, q) && ['draft', 'denied'].includes(q.status) && confirm(c, { id: 'submit', open: 'Send for approval', title: 'Send for approval?', text: 'A Senior or Head Event Team member will decide on it.', action: `/event/qotds/${id}/submit`, confirmLabel: 'Send', button: 'ghost sm' }),
    q.status === 'submitted' && approver && confirm(c, { id: 'approve', open: 'Approve', title: 'Approve this QOTD?', text: 'The author gets a task to schedule it.', action: `/event/qotds/${id}/approve`, confirmLabel: 'Approve' }),
    q.status === 'submitted' && approver && confirm(c, { id: 'deny', open: 'Deny', title: 'Deny this QOTD?', text: 'The author is told why and can edit and resubmit.', action: `/event/qotds/${id}/deny`, confirmLabel: 'Deny', danger: true, button: 'ghost sm', fields: '<label>Reason<textarea name="reason" maxlength="1000" required></textarea></label>' }),
    maySchedule(p, q) && confirm(c, { id: 'schedule', open: 'Schedule', title: 'Schedule this QOTD', text: 'Only one QOTD can run on each day.', action: `/event/qotds/${id}/schedule`, confirmLabel: 'Schedule', fields: '<label>Day<input type="date" name="day" required></label>' }),
    q.status === 'scheduled' && (canAssign(p, 'event') || isAdmin(p)) && confirm(c, { id: 'complete', open: 'Mark completed', title: 'Mark as completed?', text: 'It moves to the completed history.', action: `/event/qotds/${id}/complete`, confirmLabel: 'Mark completed', button: 'ghost sm' }),
  ].filter(Boolean);
  const body = `<p class="hint"><a href="/event/qotds">← QOTDs</a></p><h2>${esc(q.question)}</h2>
  <p class="sub">${pill(STATUS[q.status][0], STATUS[q.status][1])}${q.status === 'approved' ? ` ${pill('Needs scheduling', 'warn')}` : ''}${q.tag ? ` ${pill(q.tag, 'blue')}` : ''}</p>
  <div class="panel"><dl class="facts"><dt>Author</dt><dd>${esc(q.author_name)}</dd><dt>Created</dt><dd>${when(q.created_at)}</dd><dt>Scheduled for</dt><dd>${nice(q.scheduled_for)}</dd></dl></div>
  ${actions.length ? `<div class="bar-actions">${actions.join('')}</div>` : ''}
  <h3 class="sub-h">History</h3>${history.length ? `<ol class="timeline">${history.map(h => `<li><span class="when">${when(h.at)}</span><br>${esc({ submitted: 'Submitted', approved: 'Approved', denied: 'Denied' }[h.action])} by ${esc(h.actor_name)}${h.reason ? `<br><span class="hint">${esc(h.reason)}</span>` : ''}</li>`).join('')}</ol>` : '<p class="hint">Not submitted yet.</p>'}`;
  return view('QOTD', 'qotds', body);
}

export async function decideQotd(c, id, decision) {
  const { ctx, p, form } = c, now = ctx.now();
  if (!canApprove(p, 'event')) throw new UserError('Only Senior and Head Event Team members can decide on QOTDs.');
  const q = id && await ctx.db.one('SELECT * FROM qotds WHERE id=?', [id]);
  if (!q) return missing();
  if (q.status !== 'submitted') throw new UserError('This QOTD has already been decided.');
  if (q.author_id === p.id) throw new UserError('You can’t decide on your own QOTD.');
  const reason = text(form, 'reason', 'The reason', { max: 1000, optional: decision === 'approved' });
  const next = decision === 'approved' ? 'approved' : 'denied';
  const res = await ctx.db.exec("UPDATE qotds SET status=?, updated_at=? WHERE id=? AND status='submitted'", [next, now, id]);
  if (!res.rowsAffected) throw new UserError('This QOTD has already been decided.');
  const A = lastId('qotd_approvals');
  const stmts = [
    ['INSERT INTO qotd_approvals (qotd_id, action, actor_id, actor_name, reason, at) VALUES (?,?,?,?,?,?)', [id, next, p.id, p.name, reason, now]],
    auditStmt(p, `qotd.${decision === 'approved' ? 'approve' : 'deny'}`, 'qotd', id, { status: 'submitted' }, { status: next, reason }, now),
    notifyStmt(q.author_id, `qotd-${next}`, decision === 'approved' ? 'Your QOTD was approved' : 'Your QOTD was denied',
      decision === 'approved' ? `“${q.question.slice(0, 80)}” was approved. Schedule it for a day.` : `“${q.question.slice(0, 80)}” was denied by ${p.name}: ${reason}`, `/event/qotds/${id}`, withId(`qotd-${next}:`, A), now),
  ];
  if (decision === 'approved') { // the author gets a task to schedule it, once
    const author = await memberOf(ctx, q.author_id, 'event');
    if (author) {
      const T = lastId('staff_tasks');
      stmts.push(
        ["INSERT OR IGNORE INTO staff_tasks (title, description, department, source, source_ref, created_by, created_by_name, created_by_senior, created_at, updated_at) VALUES (?,?,'event','qotd',?,'system','DevLounge Staff',1,?,?)", [`Schedule QOTD #${id}`, `“${q.question}” was approved. Pick a day for it on the QOTDs page.`, String(id), now, now]],
        [`INSERT INTO task_assignments (task_id, assignee_id, assignee_name, assigned_by, assigned_by_name, assigned_at) SELECT id,?,?,'system','DevLounge Staff',? FROM staff_tasks WHERE source='qotd' AND source_ref=? AND NOT EXISTS (SELECT 1 FROM task_assignments WHERE task_id=staff_tasks.id)`, [q.author_id, author, now, String(id)]],
      );
    }
  }
  await ctx.db.batch(stmts);
  return done(String(form.get('return') ?? '').startsWith('/event/') ? String(form.get('return')) : `/event/qotds/${id}`, decision === 'approved' ? 'QOTD approved.' : 'QOTD denied.');
}

async function schedule(c) {
  const { ctx, p, form } = c, id = intParam(c.params.id), now = ctx.now();
  const q = id && await ctx.db.one('SELECT * FROM qotds WHERE id=?', [id]);
  if (!q) return missing();
  if (!maySchedule(p, q)) throw new UserError(q.status === 'approved' ? 'Only the author or a Senior Event Team member can schedule this.' : 'Only approved QOTDs can be scheduled.');
  const day = date(form, 'day', 'The day');
  if (day < today(ctx)) throw new UserError('Pick today or a later day.');
  const clash = await ctx.db.one("SELECT id FROM qotds WHERE scheduled_for=? AND status IN ('scheduled','completed')", [day]);
  if (clash) throw new UserError(`QOTD #${clash.id} is already scheduled for that day.`);
  let res;
  try { res = await ctx.db.exec("UPDATE qotds SET status='scheduled', scheduled_for=?, scheduled_by=?, updated_at=? WHERE id=? AND status='approved'", [day, p.id, now, id]); }
  catch (e) { if (/UNIQUE/.test(String(e.message))) throw new UserError('Another QOTD is already scheduled for that day.'); throw e; } // two people picking the same day at once
  if (!res.rowsAffected) throw new UserError('This QOTD has already been scheduled.');
  await ctx.db.batch([
    auditStmt(p, 'qotd.schedule', 'qotd', id, { status: 'approved' }, { status: 'scheduled', day }, now),
    // The reminder task has done its job.
    ["UPDATE staff_tasks SET status='complete', updated_at=? WHERE source='qotd' AND source_ref=? AND status='incomplete'", [now, String(id)]],
    ["INSERT OR IGNORE INTO task_completions (task_id, completed_by, completed_by_name, completed_at, notes) SELECT id,?,?,?,? FROM staff_tasks WHERE source='qotd' AND source_ref=? AND status='complete'", [p.id, p.name, now, `Scheduled for ${day}.`, String(id)]],
  ]);
  return done(`/event/qotds/${id}`, `Scheduled for ${day}.`);
}

async function complete(c) {
  const { ctx, p } = c, id = intParam(c.params.id), now = ctx.now();
  const res = await ctx.db.exec("UPDATE qotds SET status='completed', updated_at=? WHERE id=? AND status='scheduled'", [now, id]);
  if (!res.rowsAffected) throw new UserError('Only scheduled QOTDs can be completed.');
  await ctx.db.batch([auditStmt(p, 'qotd.complete', 'qotd', id, { status: 'scheduled' }, { status: 'completed' }, now)]);
  return done(`/event/qotds/${id}`, 'Marked as completed.');
}

const withQotd = fn => async c => { const id = intParam(c.params.id); const q = id && await c.ctx.db.one('SELECT * FROM qotds WHERE id=?', [id]); return q ? fn(c, q) : missing(); };

export const routes = [
  ['GET', '/event/qotds', { can: mayView }, list],
  ['GET', '/event/qotds/new', { can: mayWork }, c => editor(c)],
  ['POST', '/event/qotds/new', { can: mayWork }, c => save(c)],
  ['GET', '/event/qotds/:id', { can: mayView }, detail],
  ['GET', '/event/qotds/:id/edit', { can: mayWork }, withQotd((c, q) => (mayEdit(c.p, q) ? editor(c, q) : missing()))],
  ['POST', '/event/qotds/:id/edit', { can: mayWork }, withQotd((c, q) => save(c, q))],
  ['POST', '/event/qotds/:id/submit', { can: mayWork }, async c => { const id = intParam(c.params.id); if (!id) return missing(); await submit(c, id); return done(`/event/qotds/${id}`, 'Sent for approval.'); }],
  ['POST', '/event/qotds/:id/approve', { can: p => canApprove(p, 'event') }, c => decideQotd(c, intParam(c.params.id), 'approved')],
  ['POST', '/event/qotds/:id/deny', { can: p => canApprove(p, 'event') }, c => decideQotd(c, intParam(c.params.id), 'denied')],
  ['POST', '/event/qotds/:id/schedule', { can: mayWork }, schedule],
  ['POST', '/event/qotds/:id/complete', { can: p => canAssign(p, 'event') || isAdmin(p) }, complete],
];
