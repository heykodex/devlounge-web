/** Assigned Tasks, task details, and assigning tasks to department staff. */
import { esc } from './web.mjs';
import { resolveStaff } from './staff-identity.mjs';
import { DEPARTMENTS, rankIn, canAssign, isAdmin, principalFrom } from './staff-permissions.mjs';
import { auditStmt, notifyStmt, lastId, withId, directory } from './staff-data.mjs';
import { view, done, forbidden, missing, text, date, dateToTs, intParam, UserError } from './staff-kit.mjs';
import { empty, pill, when, day, csrfField, confirm } from './staff-ui.mjs';

const DEPT_NAME = d => DEPARTMENTS[d]?.name ?? d;
const TASK_SQL = `SELECT t.*, a.assignee_id, a.assignee_name, a.assigned_by, a.assigned_by_name, a.assigned_at,
  c.completed_by, c.completed_by_name, c.completed_at, c.notes
  FROM staff_tasks t JOIN task_assignments a ON a.task_id=t.id LEFT JOIN task_completions c ON c.task_id=t.id`;

const isHead = (p, dept) => rankIn(p, dept) >= 4;
/** Assignee, the person who assigned it, that department's head, and Administrators. */
export const canSeeTask = (p, t) => t.assignee_id === p.id || t.assigned_by === p.id || isHead(p, t.department) || isAdmin(p);
export const canChangeTask = canSeeTask;

const row = t => `<li><a class="row" href="/tasks/${t.id}"><span><span class="t">${esc(t.title)}</span><br><span class="m">Task #${t.id} · ${esc(DEPT_NAME(t.department))} · assigned by ${esc(t.assigned_by_name)} · ${day(t.assigned_at)}</span></span>
  <span class="r">${t.status === 'complete' ? pill('Complete', 'ok') : t.due_at ? `Due ${day(t.due_at)}` : ''}</span></a></li>`;

async function landing(c) {
  const { ctx, p } = c, mine = `${TASK_SQL} WHERE a.assignee_id=? AND t.status<>'archived'`;
  const [open, doneN] = await Promise.all(['incomplete', 'complete'].map(async s => Number((await ctx.db.one('SELECT COUNT(*) n FROM staff_tasks t JOIN task_assignments a ON a.task_id=t.id WHERE a.assignee_id=? AND t.status=?', [p.id, s])).n)));
  const recent = await ctx.db.all(`${mine} ORDER BY t.created_at DESC, t.id DESC LIMIT 8`, [p.id]);
  const body = `<h2>Assigned Tasks</h2><p class="sub">Work other staff have handed to you.</p>
  <div class="grid g2"><a class="stat" href="/tasks#incomplete"><b>${open}</b><span>Incomplete</span></a><a class="stat done" href="/tasks#complete"><b>${doneN}</b><span>Complete</span></a></div>
  <h3 class="sub-h">Recent tasks</h3>
  ${recent.length ? `<div class="panel flush"><ul class="list">${recent.map(row).join('')}</ul></div><p class="hint"><a href="/tasks">See all tasks</a></p>`
    : empty('inbox', 'No tasks yet', 'When a senior staff member assigns you something, it shows up here.')}`;
  return view('Assigned Tasks', 'tasks', body);
}

async function window_(c) {
  const rows = await c.ctx.db.all(`${TASK_SQL} WHERE a.assignee_id=? AND t.status<>'archived' ORDER BY t.created_at DESC, t.id DESC`, [c.p.id]);
  const inc = rows.filter(t => t.status === 'incomplete'), com = rows.filter(t => t.status === 'complete');
  const line = (t, text) => `<li><div class="row"><span class="t">${text}</span><span class="r">${day(t.status === 'complete' ? t.completed_at : t.assigned_at)}</span></div></li>`;
  const body = `<h2>Your tasks</h2><p class="sub">Open a task to see the full details.</p>
  <h3 id="incomplete">Incomplete <span class="pill blue">${inc.length}</span></h3>
  ${inc.length ? `<div class="panel flush"><ul class="list">${inc.map(t => line(t, `<a href="/tasks/${t.id}">Task #${t.id}</a> was assigned to you by ${esc(t.assigned_by_name)} with respect to the ${esc(DEPT_NAME(t.department))} department.`)).join('')}</ul></div>`
    : empty('check', 'Nothing left to do', 'You have no incomplete tasks.')}
  <h3 id="complete" class="sub-h">Complete <span class="pill ok">${com.length}</span></h3>
  ${com.length ? `<div class="panel flush"><ul class="list">${com.map(t => line(t, `Task #${t.id} was completed by <a href="/tasks/${t.id}">you</a>.`)).join('')}</ul></div>`
    : empty('inbox', 'No completed tasks yet', 'Finished tasks are kept here.')}`;
  return view('Your tasks', 'tasks', body);
}

async function details(c) {
  const id = intParam(c.params.id);
  const t = id && await c.ctx.db.one(`${TASK_SQL} WHERE t.id=?`, [id]);
  if (!t || !canSeeTask(c.p, t)) return missing();
  const mayChange = canChangeTask(c.p, t) && t.status === 'incomplete';
  const body = `<p class="hint"><a href="${t.assignee_id === c.p.id ? '/tasks' : '/'}">← Tasks</a></p>
  <h2>${esc(t.title)}</h2><p class="sub">Task #${t.id} ${t.status === 'complete' ? pill('Complete', 'ok') : pill('Incomplete', 'warn')}${t.source === 'qotd' ? ` ${pill('From a QOTD', 'blue')}` : ''}</p>
  <div class="panel"><dl class="facts">
    <dt>Description</dt><dd>${t.description ? esc(t.description).replace(/\n/g, '<br>') : '—'}</dd>
    <dt>Assigned to</dt><dd>${esc(t.assignee_name)}</dd><dt>Assigned by</dt><dd>${esc(t.assigned_by_name)}</dd>
    <dt>Department</dt><dd>${esc(DEPT_NAME(t.department))}</dd><dt>Created</dt><dd>${when(t.created_at)}</dd>
    <dt>Due</dt><dd>${t.due_at ? day(t.due_at) : 'No deadline'}</dd>
    <dt>Status</dt><dd>${t.status === 'complete' ? 'Complete' : 'Incomplete'}</dd>
    ${t.status === 'complete' ? `<dt>Completed</dt><dd>${when(t.completed_at)} by ${esc(t.completed_by_name)}</dd><dt>Notes</dt><dd>${t.notes ? esc(t.notes).replace(/\n/g, '<br>') : '—'}</dd>` : ''}
  </dl></div>
  ${mayChange ? `<div class="bar-actions">${confirm(c, { id: 'done', open: 'Mark done', title: `Mark Task #${t.id} as done?`, text: 'This records you and the time. It can’t be undone.', action: `/tasks/${t.id}/done`, confirmLabel: 'Mark done',
    fields: '<label>Notes <small>Optional</small><textarea name="notes" maxlength="1000"></textarea></label>' })}</div>` : ''}`;
  return view(`Task #${t.id}`, 'tasks', body);
}

async function markDone(c) {
  const { ctx, p } = c, id = intParam(c.params.id);
  const t = id && await ctx.db.one(`${TASK_SQL} WHERE t.id=?`, [id]);
  if (!t || !canSeeTask(p, t)) return missing();
  if (!canChangeTask(p, t)) return forbidden();
  if (t.status !== 'incomplete') throw new UserError('This task is already complete.');
  const notes = text(c.form, 'notes', 'Notes', { max: 1000, optional: true }), now = ctx.now();
  const res = await ctx.db.exec("UPDATE staff_tasks SET status='complete', updated_at=? WHERE id=? AND status='incomplete'", [now, id]);
  if (!res.rowsAffected) throw new UserError('This task is already complete.');
  await ctx.db.batch([
    ['INSERT INTO task_completions (task_id, completed_by, completed_by_name, completed_at, notes) VALUES (?,?,?,?,?)', [id, p.id, p.name, now, notes]],
    auditStmt(p, 'task.complete', 'task', id, { status: 'incomplete' }, { status: 'complete', notes }, now),
    ...(t.assigned_by !== p.id && /^\d+$/.test(t.assigned_by) ? [notifyStmt(t.assigned_by, 'task-completed', `Task #${id} was completed`, `${p.name} completed “${t.title}”.`, `/tasks/${id}`, `task-completed:${id}`, now)] : []),
  ]);
  return done(c.url.pathname.replace(/\/done$/, ''), `Task #${id} marked as done.`);
}

/** Assign Tasks, for one department. */
function assignPage(dept) {
  const path = dept === 'moderator' ? '/mod/assign' : '/event/assign';
  const active = `assign-${dept}`;
  return async c => {
    const { ctx, p } = c;
    const people = await directory(ctx, dept);
    const admin = isAdmin(p) || isHead(p, dept);
    const list = await ctx.db.all(`${TASK_SQL} WHERE t.department=? ${admin ? '' : 'AND a.assigned_by=?'} ORDER BY t.created_at DESC, t.id DESC LIMIT 30`, admin ? [dept] : [dept, p.id]);
    const body = `<h2>Assign Tasks</h2><p class="sub">Give a ${esc(DEPT_NAME(dept))} staff member something to do. They’re notified straight away.</p>
    ${people.length ? `<form class="stack panel" method="post" action="${path}">${csrfField(c)}
      <label>Staff member<select name="assignee" required><option value="">Choose someone…</option>${people.map(u => `<option value="${esc(u.user_id)}">${esc(u.name)}</option>`).join('')}</select>
        <small>People appear here after they have opened the staff portal once.</small></label>
      <label>Title<input type="text" name="title" maxlength="120" required></label>
      <label>Description<textarea name="description" maxlength="2000"></textarea></label>
      <label>Deadline <small>Optional</small><input type="date" name="due"></label>
      <div><button class="btn sm" type="submit">Assign task</button></div></form>`
      : empty('inbox', 'No one to assign yet', `No ${DEPT_NAME(dept)} staff have opened the portal. Once they log in, they’ll show up here.`)}
    <h3 class="sub-h">${admin ? 'Tasks in this department' : 'Tasks you assigned'}</h3>
    ${list.length ? `<div class="panel flush"><ul class="list">${list.map(t => `<li><a class="row" href="/tasks/${t.id}"><span><span class="t">${esc(t.title)}</span><br><span class="m">Task #${t.id} · to ${esc(t.assignee_name)} · by ${esc(t.assigned_by_name)} · ${day(t.assigned_at)}</span></span><span class="r">${t.status === 'complete' ? pill('Complete', 'ok') : pill('Incomplete', 'warn')}</span></a></li>`).join('')}</ul></div>`
      : empty('inbox', 'Nothing assigned yet', 'Tasks you assign will be listed here.')}`;
    return view('Assign Tasks', active, body);
  };
}

function assignAction(dept) {
  const path = dept === 'moderator' ? '/mod/assign' : '/event/assign';
  return async c => {
    const { ctx, p, form } = c, now = ctx.now();
    const assignee = String(form.get('assignee') ?? '');
    if (!/^\d{17,20}$/.test(assignee)) throw new UserError('Choose a staff member.');
    const title = text(c.form, 'title', 'Title', { max: 120 }), description = text(c.form, 'description', 'Description', { max: 2000, optional: true });
    const dueDay = date(c.form, 'due', 'Deadline', { optional: true }), due = dueDay ? dateToTs(dueDay) : null;
    if (due && due < now) throw new UserError('The deadline can’t be in the past.');
    // The person must belong to this department right now, according to Discord.
    const member = await ctx.discord.getMember(ctx.config.guildId, assignee);
    const identity = member && resolveStaff(member.roles ?? [], ctx.staff);
    const target = identity?.authorized ? principalFrom(identity, { id: assignee }) : null;
    if (!target || rankIn(target, dept) < 1) throw new UserError(`That person isn’t in the ${DEPT_NAME(dept)} department.`);
    const name = (await ctx.db.one('SELECT name FROM staff_activity WHERE user_id=?', [assignee]))?.name ?? member.user?.global_name ?? member.user?.username ?? assignee;
    const T = lastId('staff_tasks');
    await ctx.db.batch([
      ['INSERT INTO staff_tasks (title, description, department, due_at, created_by, created_by_name, created_by_senior, created_at, updated_at) VALUES (?,?,?,?,?,?,1,?,?)', [title, description, dept, due, p.id, p.name, now, now]],
      [`INSERT INTO task_assignments (task_id, assignee_id, assignee_name, assigned_by, assigned_by_name, assigned_at) VALUES (${T.sql},?,?,?,?,?)`, [assignee, name, p.id, p.name, now]],
      auditStmt(p, 'task.assign', 'task', T, null, { title, assignee, department: dept, due }, now),
      notifyStmt(assignee, 'task-assigned', 'New task assigned', `${p.name} assigned you “${title}” (${DEPT_NAME(dept)}).`, withId('/tasks/', T), withId('task-assigned:', T), now),
    ]);
    return done(path, `Task assigned to ${name}.`);
  };
}

export const routes = [
  ['GET', '/', {}, landing],
  ['GET', '/tasks', {}, window_],
  ['GET', '/tasks/:id', {}, details],
  ['POST', '/tasks/:id/done', {}, markDone],
  ['GET', '/mod/assign', { can: p => canAssign(p, 'moderator') }, assignPage('moderator')],
  ['POST', '/mod/assign', { can: p => canAssign(p, 'moderator') }, assignAction('moderator')],
  ['GET', '/event/assign', { can: p => canAssign(p, 'event') }, assignPage('event')],
  ['POST', '/event/assign', { can: p => canAssign(p, 'event') }, assignAction('event')],
];
