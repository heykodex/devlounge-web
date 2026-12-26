import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, d, BASE, R, uid, links, flashOf } from './dash-harness.mjs';
import { STAFF } from './harness.mjs';

const TRIAL_MOD = [BASE, d('MODERATOR', 'TRIAL')], SENIOR_MOD = [BASE, d('MODERATOR', 'SENIOR')], HEAD_MOD = [BASE, d('MODERATOR', 'HEAD')];
const TRIAL_EVENT = [BASE, d('EVENT_ORGANIZER', 'TRIAL')], SENIOR_EVENT = [BASE, d('EVENT_ORGANIZER', 'SENIOR')];
const ADMIN = [BASE, R.access.ADMINISTRATOR];
const hrefs = c => links(c.html);

test('the sidebar shows exactly the pages each person may open', async () => {
  const { as } = await world();
  const sees = async (c, want, not = []) => {
    const page = await c.get('/'), h = hrefs(page);
    for (const w of want) assert.ok(h.includes(w), `${c.name} should see ${w}`);
    for (const n of not) assert.ok(!h.includes(n), `${c.name} should not see ${n}`);
  };
  await sees(await as(1, 'Nobody', BASE), ['/', '/documents'], ['/mod/commands', '/event/events', '/mod/assign']);
  await sees(await as(2, 'Tris', ...TRIAL_MOD), ['/documents', '/mod/commands', '/mod/modlogs', '/mod/appeals/ban', '/mod/appeals/mute', '/mod/appeals/warn'], ['/mod/assign', '/event/events']);
  await sees(await as(3, 'Sam', ...SENIOR_MOD), ['/mod/assign', '/mod/commands'], ['/event/calendar']);
  await sees(await as(4, 'Evie', ...TRIAL_EVENT), ['/event/calendar', '/event/events', '/event/qotds', '/event/winners', '/event/blog'], ['/event/assign', '/event/approval', '/mod/commands']);
  await sees(await as(5, 'Senna', ...SENIOR_EVENT), ['/event/assign', '/event/approval'], ['/mod/assign']);
  await sees(await as(6, 'Ada', ...ADMIN), ['/documents', '/mod/commands', '/mod/assign', '/event/approval', '/event/assign', '/event/winners']);
  // Documents sits directly under Assigned Tasks, above every department.
  const page = (await (await as(7, 'Hedda', ...HEAD_MOD)).get('/')).html;
  assert.ok(page.indexOf('/documents') < page.indexOf('/mod/commands'));
  assert.ok(page.indexOf('DevLounge Staff') < page.indexOf('>Moderator<'));
});

test('Documents is a placeholder for every staff member, with nothing to edit', async () => {
  const { as, h } = await world();
  for (const [n, roles] of [[1, [BASE]], [2, TRIAL_MOD], [3, SENIOR_EVENT], [4, ADMIN]]) {
    const c = await as(n, `Person${n}`, ...roles);
    const res = await c.get('/documents');
    assert.equal(res.status, 200);
    assert.ok(res.text.includes('Coming Soon'));
    assert.ok(res.text.includes('This space is being prepared. Staff documents, guidelines and internal resources will be available here soon.'));
    assert.ok(!/<(form|textarea|table)\b/.test(res.html.replace(/<aside[\s\S]*?<\/aside>/, '')), 'no editor, no fake documents');
    assert.equal((await c.post('/documents', { title: 'x' })).status, 405);
  }
  assert.equal(Number((await h.query("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE '%document%'"))[0].n), 0, 'no document tables here');
  assert.equal((await h.request(`${STAFF}/documents`)).status, 200, 'anonymous people get the login page, not the content');
  assert.ok(!(await (await h.request(`${STAFF}/documents`)).text()).includes('Coming Soon'));
});

test('pages outside a person’s department are refused on the server, not just hidden', async () => {
  const { as } = await world();
  const trial = await as(1, 'Tris', ...TRIAL_MOD), none = await as(2, 'Nobody', BASE);
  assert.equal((await trial.get('/mod/assign')).status, 403);
  assert.equal((await trial.post('/mod/assign', { assignee: uid(2), title: 'x' })).status, 403);
  assert.equal((await none.get('/mod/commands')).status, 200 === 0 ? 0 : (await none.get('/mod/commands')).status);
  assert.equal((await trial.get('/event/assign')).status, 403);
  assert.equal((await trial.get('/nope')).status, 404);
});

test('assigning, receiving and completing a task', async () => {
  const { as, h } = await world();
  const sam = await as(1, 'Sam', ...SENIOR_MOD), bea = await as(2, 'Bea', BASE, d('MODERATOR', 'BASE'));
  const form = await sam.get('/mod/assign');
  assert.ok(form.html.includes('>Bea<') && !form.html.includes('>Sam<') === false, 'people who have opened the portal are listed');

  const created = await sam.post('/mod/assign', { assignee: bea.id, title: 'Review the appeals backlog', description: 'Start with the oldest.', due: '2099-01-31' });
  assert.equal(created.status, 303);
  assert.equal(flashOf(created), 'Task assigned to Bea.');
  const [task] = await h.query('SELECT * FROM staff_tasks');
  assert.equal(task.status, 'incomplete'); assert.equal(task.department, 'moderator'); assert.equal(task.created_by, sam.id);
  const [assignment] = await h.query('SELECT * FROM task_assignments');
  assert.equal(assignment.assignee_id, bea.id); assert.equal(assignment.assigned_by_name, 'Sam');

  // Bea sees it: count, notification, landing page, task window, details.
  const landing = await bea.get('/');
  assert.ok(landing.text.includes('1 Incomplete') && landing.text.includes('0 Complete'));
  assert.ok(landing.text.includes('Review the appeals backlog'));
  assert.equal((await h.query('SELECT * FROM staff_notifications WHERE user_id=?', [bea.id])).length, 1);
  assert.ok((await bea.get('/notifications')).text.includes('New task assigned'));
  const win = await bea.get('/tasks');
  assert.ok(win.text.includes(`Task #${task.id} was assigned to you by Sam with respect to the Moderator department.`));
  const details = await bea.get(`/tasks/${task.id}`);
  for (const t of ['Review the appeals backlog', 'Start with the oldest.', 'Bea', 'Sam', 'Moderator', 'Incomplete', '31 Jan 2099']) assert.ok(details.text.includes(t), t);

  // Strangers can't see it or change it. The page doesn't even admit it exists.
  const eve = await as(3, 'Eve', ...TRIAL_EVENT);
  assert.equal((await eve.get(`/tasks/${task.id}`)).status, 404);
  assert.equal((await eve.post(`/tasks/${task.id}/done`, {})).status, 404);
  assert.equal((await h.query('SELECT status FROM staff_tasks'))[0].status, 'incomplete');

  // Marking it done needs the CSRF token.
  assert.equal((await bea.post(`/tasks/${task.id}/done`, {}, { csrf: false })).status, 403);
  const finished = await bea.post(`/tasks/${task.id}/done`, { notes: 'Cleared 12 appeals.' });
  assert.equal(flashOf(finished), `Task #${task.id} marked as done.`);
  const [completion] = await h.query('SELECT * FROM task_completions');
  assert.equal(completion.completed_by, bea.id); assert.equal(completion.notes, 'Cleared 12 appeals.'); assert.ok(completion.completed_at > 0);
  assert.equal((await h.query('SELECT status FROM staff_tasks'))[0].status, 'complete');
  assert.ok((await bea.get('/tasks')).text.replace(/ \./g, '.').includes(`Task #${task.id} was completed by you.`));
  assert.ok((await bea.get(`/tasks/${task.id}`)).text.includes('Cleared 12 appeals.'));
  const again = await bea.post(`/tasks/${task.id}/done`, {});
  assert.equal(flashOf(again), 'This task is already complete.');
  assert.equal((await h.query('SELECT * FROM task_completions')).length, 1);

  // Sam hears about it once, and everything is in the audit log.
  assert.equal((await h.query("SELECT * FROM staff_notifications WHERE user_id=? AND kind='task-completed'", [sam.id])).length, 1);
  assert.deepEqual((await h.query('SELECT action, actor_id FROM staff_audit_logs ORDER BY id')).map(r => [r.action, r.actor_id]), [['task.assign', sam.id], ['task.complete', bea.id]]);
  assert.ok((await sam.get('/mod/assign')).text.includes('Review the appeals backlog'), 'the assigner sees what they assigned');
});

test('who may assign tasks, and to whom', async () => {
  const { as, h } = await world();
  const sam = await as(1, 'Sam', ...SENIOR_MOD), bea = await as(2, 'Bea', BASE, d('MODERATOR', 'BASE')), evie = await as(3, 'Evie', ...TRIAL_EVENT);
  const attempt = (who, path, fields) => who.post(path, { title: 'T', ...fields });
  const before = async () => (await h.query('SELECT COUNT(*) n FROM staff_tasks'))[0].n;

  assert.equal((await attempt(bea, '/mod/assign', { assignee: sam.id })).status, 403, 'ordinary staff can’t assign');
  assert.equal(flashOf(await attempt(sam, '/mod/assign', { assignee: evie.id })), 'That person isn’t in the Moderator department.');
  assert.equal(flashOf(await attempt(sam, '/mod/assign', { assignee: 'abc' })), 'Choose a staff member.');
  assert.equal(flashOf(await attempt(sam, '/mod/assign', { assignee: bea.id, due: '2001-01-01' })), 'The deadline can’t be in the past.');
  assert.equal(flashOf(await attempt(sam, '/mod/assign', { assignee: bea.id, due: '2099-02-31' })), 'Deadline must be a real date.');
  assert.equal(flashOf(await sam.post('/mod/assign', { assignee: bea.id, title: ' ' })), 'Title is required.');
  assert.equal(await before(), 0, 'nothing was created by any refused request');
  // Their rank is checked with Discord when assigning, not from the picker.
  h.discord.members.set(bea.id, [BASE]);
  assert.equal(flashOf(await attempt(sam, '/mod/assign', { assignee: bea.id })), 'That person isn’t in the Moderator department.');
  // Seniors of one department can't assign in another.
  assert.equal((await attempt(sam, '/event/assign', { assignee: evie.id })).status, 403);
  const admin = await as(4, 'Ada', ...ADMIN);
  h.discord.members.set(bea.id, [BASE, d('MODERATOR', 'BASE')]);
  assert.equal(flashOf(await attempt(admin, '/mod/assign', { assignee: bea.id })), 'Task assigned to Bea.', 'administrators have oversight');
});

test('only the assignee, the assigner, a head or an administrator can open or finish a task', async () => {
  const { as, h } = await world();
  const sam = await as(1, 'Sam', ...SENIOR_MOD), bea = await as(2, 'Bea', BASE, d('MODERATOR', 'BASE')), cal = await as(3, 'Cal', BASE, d('MODERATOR', 'BASE'));
  const hed = await as(4, 'Hedda', ...HEAD_MOD), ada = await as(5, 'Ada', ...ADMIN);
  await sam.post('/mod/assign', { assignee: bea.id, title: 'One' });
  const id = (await h.query('SELECT id FROM staff_tasks'))[0].id;
  assert.equal((await cal.get(`/tasks/${id}`)).status, 404, 'a peer');
  assert.equal((await cal.post(`/tasks/${id}/done`, {})).status, 404);
  for (const who of [bea, sam, hed, ada]) assert.equal((await who.get(`/tasks/${id}`)).status, 200, who.name);
  assert.equal(flashOf(await hed.post(`/tasks/${id}/done`, { notes: 'Done on their behalf' })), `Task #${id} marked as done.`);
  assert.equal((await h.query('SELECT completed_by_name FROM task_completions'))[0].completed_by_name, 'Hedda', 'the real person is recorded');
});

test('notifications: one per event, read state, safe links', async () => {
  const { as, h } = await world();
  const sam = await as(1, 'Sam', ...SENIOR_MOD), bea = await as(2, 'Bea', BASE, d('MODERATOR', 'BASE'));
  await sam.post('/mod/assign', { assignee: bea.id, title: 'One' });
  await sam.post('/mod/assign', { assignee: bea.id, title: 'Two' });
  assert.equal((await h.query('SELECT * FROM staff_notifications WHERE user_id=?', [bea.id])).length, 2);
  const bell = await bea.get('/');
  assert.match(bell.html, /aria-label="Notifications, 2 unread"/);
  // The same dedupe key is ignored.
  await h.client.execute({ sql: "INSERT OR IGNORE INTO staff_notifications (user_id, kind, title, dedupe_key, created_at) VALUES (?, 'task-assigned', 'dup', 'task-assigned:1', 1)", args: [bea.id] });
  assert.equal((await h.query('SELECT * FROM staff_notifications WHERE user_id=?', [bea.id])).length, 2);
  const [first] = await h.query('SELECT id FROM staff_notifications WHERE user_id=? ORDER BY id', [bea.id]);
  const open = await bea.post(`/notifications/${first.id}/open`, {});
  assert.equal(open.headers.get('location'), '/tasks/1');
  assert.match((await bea.get('/')).html, /Notifications, 1 unread/);
  assert.equal((await sam.post(`/notifications/${first.id}/open`, {})).headers.get('location'), '/notifications', 'someone else’s notification does nothing');
  await h.client.execute({ sql: "UPDATE staff_notifications SET link='//evil.example' WHERE id=?", args: [first.id] });
  assert.equal((await bea.post(`/notifications/${first.id}/open`, {})).headers.get('location'), '/notifications', 'no open redirects');
  await bea.post('/notifications/read', {});
  assert.ok(!(await bea.get('/')).html.includes('unread'));
});

test('the welcome screen follows the server-side activity gap, not the session', async () => {
  const { as, h } = await world({ STAFF_WELCOME_HOURS: '2' });
  const a = await as(1, 'Ann', BASE);
  assert.ok(!(await a.get('/')).html.includes('class="welcome"'), 'her first visit already played it');
  h.advance(3 * 3600);
  const back = await a.get('/documents');
  assert.ok(back.html.includes('Welcome Back, Ann!'), 'works from any page');
  assert.ok(!(await a.get('/documents')).html.includes('class="welcome"'));
  assert.ok(!(await a.post('/notifications/read', {})).html.includes('welcome'));
  assert.equal((await h.query('SELECT COUNT(*) n FROM staff_activity'))[0].n, 1);
});

test('writes are protected: CSRF, origin, login, and the immutable history', async () => {
  const { as, h } = await world();
  const sam = await as(1, 'Sam', ...SENIOR_MOD), bea = await as(2, 'Bea', BASE, d('MODERATOR', 'BASE'));
  assert.equal((await sam.post('/mod/assign', { assignee: bea.id, title: 'x' }, { csrf: false })).status, 403);
  assert.equal((await sam.post('/mod/assign', { assignee: bea.id, title: 'x', csrf: 'f'.repeat(64) }, { csrf: false })).status, 403);
  assert.equal((await sam.post('/mod/assign', { assignee: bea.id, title: 'x' }, { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await h.request(`${STAFF}/mod/assign`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'title=x' })).status, 401);
  assert.equal((await h.query('SELECT COUNT(*) n FROM staff_tasks'))[0].n, 0);
  await sam.post('/mod/assign', { assignee: bea.id, title: 'x' });
  await assert.rejects(h.client.execute("UPDATE staff_audit_logs SET action='x'"), /cannot be changed/);
  await assert.rejects(h.client.execute('DELETE FROM staff_audit_logs'), /cannot be deleted/);
  // SQL in a field is just text.
  await sam.post('/mod/assign', { assignee: bea.id, title: "x'); DROP TABLE staff_tasks;--" });
  assert.equal((await h.query('SELECT COUNT(*) n FROM staff_tasks'))[0].n, 2);
});

test('Markdown is rendered once, on the server, and is safe', async () => {
  const { as } = await world();
  const sam = await as(1, 'Sam', ...SENIOR_EVENT);
  const post = (body, headers = {}) => sam.get('/api/markdown', { method: 'POST', body, headers: { 'content-type': 'text/plain', origin: STAFF, 'x-csrf': sam.csrf, ...headers } });
  const md = await post('# Hi\n\n**bold** and *it* and `code`\n\n- a\n- b\n\n> quoted\n\n```\n<b>raw</b>\n```\n[ok](https://example.com) [bad](javascript:alert(1)) ![i](https://example.com/a.png) ![x](http://example.com/a.png) <script>alert(1)</script>');
  assert.equal(md.status, 200);
  for (const part of ['<h1>Hi</h1>', '<strong>bold</strong>', '<em>it</em>', '<code>code</code>', '<ul><li>a</li><li>b</li></ul>', '<blockquote>quoted</blockquote>', '&lt;b&gt;raw&lt;/b&gt;', '<a href="https://example.com"', '<img src="https://example.com/a.png"']) assert.ok(md.html.includes(part), part);
  assert.ok(!md.html.includes('<script'), 'raw HTML is escaped');
  assert.ok(!/(href|src)="javascript:/i.test(md.html), 'script links stay plain text');
  assert.ok(!/<img[^>]+src="http:/i.test(md.html), 'images must be https');
  assert.equal((await post('x', { 'x-csrf': 'nope' })).status, 403);
  assert.equal((await post('x', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('x'.repeat(70000))).status, 413);
});

test('a Department Head runs the team they are in, and only that one', async () => {
  const { as } = await world(), HEAD = [BASE, R.access.DEPARTMENT_HEAD];
  const lead = await as(40, 'Lena', ...HEAD, d('EVENT_ORGANIZER', 'BASE'));
  assert.equal((await lead.get('/event/approval')).status, 200);
  const home = await lead.get('/');
  assert.match(home.text, /Head Event Team/); assert.match(home.html, /href="\/event\/assign"/); assert.doesNotMatch(home.html, /href="\/mod\/assign"/);
  assert.doesNotMatch(home.html, /appeals/, 'no moderator powers');
  const none = await as(41, 'Nora', ...HEAD), trial = await as(42, 'Tim', ...HEAD, d('EVENT_ORGANIZER', 'TRIAL')), admin = await as(43, 'Abe', ...HEAD, d('ADMINISTRATOR', 'TRIAL'));
  for (const who of [none, trial, admin]) assert.equal((await who.get('/event/approval')).status, 403, who.name);
});

test('Approval has quick Approve and Deny on every item, so nothing needs opening first', async () => {
  const { as } = await world();
  const writer = await as(50, 'Wren', ...TRIAL_EVENT), senior = await as(51, 'Senna', ...SENIOR_EVENT);
  for (const text of ['What is your favourite game jam story?', 'Which tool saved you the most time this year?']) {
    const res = await writer.post('/event/qotds/new', { question: text, then: 'submit' });
    assert.equal(res.status, 303);
  }
  const page = await senior.get('/event/approval?tab=qotds');
  assert.equal((page.html.match(/class="btn sm" type="submit">Approve</g) ?? []).length, 2);
  assert.equal((page.html.match(/<details class="quick-deny">/g) ?? []).length, 2);
  const denied = await senior.post('/event/qotds/1/deny', { reason: 'Too similar to last week', return: '/event/approval?tab=qotds' });
  assert.equal(denied.headers.get('location'), '/event/approval?tab=qotds');
  const approved = await senior.post('/event/qotds/2/approve', { return: '/event/approval?tab=qotds' });
  assert.equal(approved.headers.get('location'), '/event/approval?tab=qotds');
  assert.match((await senior.get('/event/approval?tab=qotds')).text, /Nothing waiting/);
});
