import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, d, BASE, R, flashOf, uid } from './dash-harness.mjs';
import { STAFF } from './harness.mjs';

const TRIAL = [BASE, d('EVENT_ORGANIZER', 'TRIAL')], MEMBER = [BASE, d('EVENT_ORGANIZER', 'BASE')], SENIOR = [BASE, d('EVENT_ORGANIZER', 'SENIOR')], HEAD = [BASE, d('EVENT_ORGANIZER', 'HEAD')];
const ADMIN = [BASE, R.access.ADMINISTRATOR], MOD = [BASE, d('MODERATOR', 'SENIOR')];
const THREAD = 'https://discord.com/channels/111111111111111111/222222222222222222';
const FUTURE = '2099-06-10';
const proposal = (extra = {}) => ({ name: 'Build-off', description: 'Teams build a castle in 30 minutes.', proposed_date: FUTURE, thread_url: THREAD, context: 'Ran well last year.', ...extra });

async function team() {
  const w = await world();
  const people = {
    trial: await w.as(1, 'Tessa', ...TRIAL), member: await w.as(2, 'Max', ...MEMBER), senior: await w.as(3, 'Senna', ...SENIOR),
    head: await w.as(4, 'Hedda', ...HEAD), admin: await w.as(5, 'Ada', ...ADMIN), mod: await w.as(6, 'Mo', ...MOD),
  };
  return { ...w, ...people };
}
const one = async (h, sql, args = []) => (await h.query(sql, args))[0];

test('proposing an event: validation, and nothing is approved automatically', async () => {
  const { h, trial, mod } = await team();
  const bad = async (fields, message) => assert.equal(flashOf(await trial.post('/event/events/new', proposal(fields))), message);
  await bad({ name: ' ' }, 'Event name is required.');
  await bad({ proposed_date: '2001-01-01' }, 'The proposed date can’t be in the past.');
  await bad({ proposed_date: '2099-13-40' }, 'Proposed date must be a real date.');
  await bad({ thread_url: 'http://discord.com/channels/1/2' }, 'The Event Ideas thread must be a full link starting with https://.');
  await bad({ thread_url: 'https://example.com/channels/111111111111111111/222222222222222222' }, 'The Event Ideas thread must be a valid link of the right kind.');
  await bad({ thread_url: 'not a url' }, 'The Event Ideas thread must be a full link starting with https://.');
  assert.equal((await one(h, 'SELECT COUNT(*) n FROM events')).n, 0);
  assert.equal((await mod.post('/event/events/new', proposal())).status, 403, 'other departments can’t propose');

  const res = await trial.post('/event/events/new', proposal());
  assert.equal(flashOf(res), 'Sent for approval.');
  const ev = await one(h, 'SELECT * FROM events');
  assert.equal(res.headers.get('location'), `/event/events/${ev.id}`);
  assert.deepEqual([ev.status, ev.organizer_id, ev.thread_url], ['pending', trial.id, THREAD]);
  assert.ok((await trial.get('/event/events?tab=pending')).text.includes('Build-off'));
  assert.ok(!(await trial.get('/event/events?tab=approved')).text.includes('Build-off'));
  assert.equal((await h.query('SELECT * FROM event_submissions')).length, 1);
});

test('approval: senior decides, never the proposer, once, with a reason for denials', async () => {
  const { h, trial, member, senior, head, admin } = await team();
  await trial.post('/event/events/new', proposal());
  await member.post('/event/events/new', proposal({ name: 'Quiz night' }));
  const [a, b] = await h.query('SELECT id FROM events ORDER BY id');
  assert.equal((await trial.post(`/event/events/${a.id}/approve`, {})).status, 403, 'trial staff can’t decide');
  assert.equal((await member.post(`/event/events/${a.id}/approve`, {})).status, 403);
  assert.ok(!(await trial.get(`/event/events/${a.id}`)).html.includes('action="/event/events/' + a.id + '/approve"'));

  assert.equal(flashOf(await senior.post(`/event/events/${a.id}/deny`, {})), 'The reason is required.');
  assert.equal((await one(h, 'SELECT status FROM events WHERE id=?', [a.id])).status, 'pending');
  assert.equal(flashOf(await senior.post(`/event/events/${a.id}/deny`, { reason: 'Too similar to last month.' })), 'Event denied.');
  assert.equal(flashOf(await head.post(`/event/events/${a.id}/approve`, {})), 'This proposal has already been decided.');
  const denied = await one(h, 'SELECT * FROM event_submissions WHERE event_id=?', [a.id]);
  assert.deepEqual([denied.decision, denied.reviewed_by, denied.reason], ['denied', senior.id, 'Too similar to last month.']);
  assert.ok((await trial.get('/notifications')).text.includes('Your event idea was denied') && (await trial.get('/notifications')).text.includes('Too similar to last month.'));
  assert.ok((await trial.get('/event/events?tab=denied')).text.includes('Build-off'));

  assert.equal(flashOf(await senior.post(`/event/events/${b.id}/approve`, {})), 'Event approved.');
  assert.equal((await one(h, 'SELECT status FROM events WHERE id=?', [b.id])).status, 'approved');
  assert.equal((await h.query("SELECT * FROM staff_notifications WHERE user_id=? AND kind='event-approved'", [member.id])).length, 1);
  // Nobody approves their own proposal, whatever their rank.
  await senior.post('/event/events/new', proposal({ name: 'Senior idea' }));
  const own = (await one(h, 'SELECT id FROM events WHERE name=?', ['Senior idea'])).id;
  assert.equal(flashOf(await senior.post(`/event/events/${own}/approve`, {})), 'You can’t decide on your own proposal.');
  assert.equal(flashOf(await admin.post(`/event/events/${own}/approve`, {})), 'Event approved.', 'someone else can');
  assert.deepEqual((await h.query("SELECT action FROM staff_audit_logs WHERE target_type='event' AND target_id=? ORDER BY id", [String(own)])).map(r => r.action), ['event.propose', 'event.approve']);
});

test('running an event: schedule, assign, reschedule, conclude', async () => {
  const { h, trial, member, senior } = await team();
  await trial.post('/event/events/new', proposal());
  const id = (await one(h, 'SELECT id FROM events')).id;
  assert.equal(flashOf(await senior.post(`/event/events/${id}/schedule`, { opens_at: '2099-06-10', concludes_at: '2099-06-12' })), 'Only approved events can be scheduled.');
  await senior.post(`/event/events/${id}/approve`, {});
  assert.equal((await member.post(`/event/events/${id}/schedule`, { opens_at: '2099-06-10', concludes_at: '2099-06-12' })).status, 403, 'only seniors schedule');
  assert.equal(flashOf(await senior.post(`/event/events/${id}/schedule`, { opens_at: '2099-06-12', concludes_at: '2099-06-10' })), 'The event can’t conclude before it opens.');
  assert.equal(flashOf(await senior.post(`/event/events/${id}/schedule`, { opens_at: '2099-06-10', concludes_at: '2099-06-12', execution_notes: 'Use the big map.' })), 'Event scheduled and under execution.');
  assert.equal((await one(h, 'SELECT status FROM events')).status, 'under_execution');
  assert.ok((await senior.get('/event/events?tab=under_execution')).text.includes('Build-off'));

  // Assigning checks Discord, and the assignee hears about it.
  assert.equal(flashOf(await senior.post(`/event/events/${id}/assign`, { staff: uid(6), responsibility: 'x' })), 'That person isn’t in the Event Team.', 'a moderator is not Event Team');
  assert.equal(flashOf(await senior.post(`/event/events/${id}/assign`, { staff: member.id, responsibility: 'Runs the announcements' })), 'Max assigned.');
  assert.ok((await member.get('/notifications')).text.includes('You were assigned to an event'));
  assert.ok((await senior.get(`/event/events/${id}`)).text.includes('Max: Runs the announcements'));

  // Moving the dates tells the assignee once per change.
  await senior.post(`/event/events/${id}/schedule`, { opens_at: '2099-06-11', concludes_at: '2099-06-13' });
  await senior.post(`/event/events/${id}/schedule`, { opens_at: '2099-06-11', concludes_at: '2099-06-13' });
  assert.equal((await h.query("SELECT * FROM staff_notifications WHERE kind='event-changed'")).length, 1);

  // The calendar spans the days, in the right month, with the assignment in the tooltip.
  const cal = await member.get('/event/calendar?month=2099-06');
  assert.equal([...cal.html.matchAll(/href="\/event\/events\/\d+"/g)].length, 3, 'one chip per day, 11th to 13th');
  assert.ok(cal.html.includes('Max: Runs the announcements') && cal.text.includes('June 2099') && cal.html.includes('month=2099-07') && cal.html.includes('month=2099-05'));
  assert.equal([...(await member.get('/event/calendar?month=2099-07')).html.matchAll(/href="\/event\/events\/\d+"/g)].length, 0);
  assert.equal((await member.get('/event/calendar?month=junk')).status, 200, 'a bad month falls back to now');

  assert.equal((await member.post(`/event/events/${id}/conclude`, {})).status, 403);
  assert.equal(flashOf(await senior.post(`/event/events/${id}/conclude`, { summary: '40 players.' })), 'Event concluded and logged.');
  assert.equal(flashOf(await senior.post(`/event/events/${id}/conclude`, {})), 'Only events that are under execution can be concluded.');
  assert.equal((await one(h, 'SELECT summary FROM event_logs')).summary, '40 players.');
  assert.ok((await senior.get('/event/events?tab=concluded')).text.includes('Build-off'));
  assert.equal((await one(h, 'SELECT COUNT(*) n FROM events')).n, 1, 'nothing deleted');
});

test('QOTDs: draft, approval, an automatic task, scheduling without clashes', async () => {
  const { h, trial, member, senior, admin } = await team();
  assert.equal(flashOf(await trial.post('/event/qotds/new', { question: ' ' })), 'The question is required.');
  const saved = await trial.post('/event/qotds/new', { question: 'What was your first game?', tag: 'gaming', then: 'save' });
  assert.equal(flashOf(saved), 'Draft saved.');
  const id = (await one(h, 'SELECT id FROM qotds')).id;
  assert.equal((await one(h, 'SELECT status FROM qotds')).status, 'draft');
  assert.equal(flashOf(await senior.post(`/event/qotds/${id}/approve`, {})), 'This QOTD has already been decided.', 'drafts can’t be approved');
  assert.equal((await senior.post(`/event/qotds/${id}/edit`, { question: 'Hijack' })).headers.get('location') !== null, true);
  assert.equal((await one(h, 'SELECT question FROM qotds')).question, 'What was your first game?', 'only the author edits');
  assert.equal(flashOf(await trial.post(`/event/qotds/${id}/submit`, {})), 'Sent for approval.');
  assert.equal(flashOf(await trial.post(`/event/qotds/${id}/submit`, {})), 'This QOTD has already been submitted.');
  assert.equal((await trial.post(`/event/qotds/${id}/approve`, {})).status, 403, 'trial staff can’t approve');

  // Denied: reason required, the author fixes and resubmits.
  assert.equal(flashOf(await senior.post(`/event/qotds/${id}/deny`, {})), 'The reason is required.');
  await senior.post(`/event/qotds/${id}/deny`, { reason: 'Too vague.' });
  assert.ok((await trial.get('/notifications')).text.includes('Too vague.'));
  await trial.post(`/event/qotds/${id}/edit`, { question: 'What was the first game you ever played?', tag: 'gaming', then: 'submit' });
  assert.equal((await one(h, 'SELECT status FROM qotds')).status, 'submitted');
  assert.equal((await h.query('SELECT * FROM qotd_approvals ORDER BY id')).map(r => r.action).join(), 'submitted,denied,submitted');

  await senior.post(`/event/qotds/${id}/approve`, {});
  const task = await one(h, "SELECT t.*, a.assignee_id FROM staff_tasks t JOIN task_assignments a ON a.task_id=t.id WHERE t.source='qotd'");
  assert.deepEqual([task.title, task.assignee_id, task.status, task.department], [`Schedule QOTD #${id}`, trial.id, 'incomplete', 'event']);
  assert.ok((await trial.get('/event/qotds?tab=approved')).text.includes('Needs scheduling'));
  assert.ok((await trial.get('/notifications')).text.includes('Your QOTD was approved'));

  // Scheduling: the author may; days can't be reused; the task closes itself.
  assert.equal(flashOf(await trial.post(`/event/qotds/${id}/schedule`, { day: '2001-01-01' })), 'Pick today or a later day.');
  assert.equal(flashOf(await trial.post(`/event/qotds/${id}/schedule`, { day: '2099-07-04' })), 'Scheduled for 2099-07-04.');
  assert.equal(flashOf(await trial.post(`/event/qotds/${id}/schedule`, { day: '2099-07-05' })), 'Only approved QOTDs can be scheduled.');
  assert.equal((await one(h, 'SELECT status FROM staff_tasks WHERE source=?', ['qotd'])).status, 'complete');
  await member.post('/event/qotds/new', { question: 'Favourite map?', then: 'submit' });
  const second = (await one(h, 'SELECT id FROM qotds WHERE author_id=?', [member.id])).id;
  await senior.post(`/event/qotds/${second}/approve`, {});
  assert.equal(flashOf(await member.post(`/event/qotds/${second}/schedule`, { day: '2099-07-04' })), `QOTD #${id} is already scheduled for that day.`);
  assert.equal(flashOf(await member.post(`/event/qotds/${second}/schedule`, { day: '2099-07-05' })), 'Scheduled for 2099-07-05.');
  // Both show on the calendar, and completion keeps the history.
  assert.ok((await member.get('/event/calendar?month=2099-07')).text.includes('QOTD: What was the first game'));
  assert.equal((await member.post(`/event/qotds/${id}/complete`, {})).status, 403);
  assert.equal(flashOf(await admin.post(`/event/qotds/${id}/complete`, {})), 'Marked as completed.');
  assert.ok((await trial.get('/event/qotds?tab=completed')).text.includes('first game'));
  assert.equal((await one(h, 'SELECT COUNT(*) n FROM qotds')).n, 2, 'nothing is ever deleted');
});

test('the Winner Log: five at most, payment details for administrators only, paid exactly once', async () => {
  const { h, trial, member, senior, admin } = await team();
  await trial.post('/event/events/new', proposal());
  const ev = (await one(h, 'SELECT id FROM events')).id;
  await senior.post(`/event/events/${ev}/approve`, {});
  const win = (n, extra = {}) => member.post('/event/winners/new', { event: String(ev), winner: uid(100 + n), prize_type: 'Robux', prize_amount: '500', payment_info: `Roblox user Winner${n}`, ...extra });
  for (let n = 1; n <= 6; n++) h.discord.profiles.set(uid(100 + n), { username: `winner${n}`, global_name: null, avatar: null });

  assert.equal(flashOf(await win(1)), 'Choose an event that is under execution or concluded.', 'only for running or finished events');
  await senior.post(`/event/events/${ev}/schedule`, { opens_at: '2099-06-10', concludes_at: '2099-06-12' });
  assert.equal(flashOf(await win(1, { winner: '123' })), 'The winner’s Discord user ID must be 17 to 20 digits.');
  assert.equal(flashOf(await win(1, { winner: uid(999) })), 'Discord doesn’t know that user ID.');
  assert.equal(flashOf(await win(1, { prize_type: 'Gold' })), 'Prize type must be Robux, Cash or Gifts.');
  assert.equal(flashOf(await win(1, { prize_amount: 'lots' })), 'The amount for Robux must be a number.');
  assert.equal(flashOf(await win(1, { prize_type: 'Cash', prize_amount: '12.345' })), 'The amount for Cash must be a number.');
  assert.equal(flashOf(await win(1, { payment_info: ' ' })), 'Payment information is required.');
  assert.equal((await one(h, 'SELECT COUNT(*) n FROM event_winners')).n, 0);
  assert.match(flashOf(await win(1)), /winner1 logged as a winner of Build-off\./);
  assert.match(flashOf(await win(2, { prize_type: 'Gifts', prize_amount: 'Nitro Classic' })), /logged/);
  assert.match(flashOf(await win(3, { prize_type: 'Cash', prize_amount: '25.50' })), /logged/);
  await win(4); await win(5);
  assert.equal(flashOf(await win(6)), 'An event can have at most 5 winners.');
  assert.equal((await one(h, 'SELECT COUNT(*) n FROM event_winners')).n, 5);
  assert.deepEqual((await h.query('SELECT payment_status FROM event_winners')).map(r => r.payment_status), Array(5).fill('unpaid'));

  // Ordinary Event Team: the table, but never a payment detail, and no way to pay.
  const page = await member.get('/event/winners');
  for (const col of ['Winner', 'Discord ID', 'Event', 'Prize type', 'Prize amount', 'Payment status']) assert.ok(page.html.includes(`<th>${col}</th>`), col);
  assert.ok(page.text.includes('Nitro Classic') && page.text.includes('25.50') && page.text.includes('Unpaid'));
  assert.ok(!page.html.includes('Winner1') && !page.html.includes('Roblox user'), 'no payment information');
  const first = (await one(h, 'SELECT id FROM event_winners ORDER BY id')).id;
  for (const who of [member, trial, senior]) {
    assert.equal((await who.get(`/event/winners/${first}`)).status, 403, 'no payment details page');
    assert.equal((await who.post(`/event/winners/${first}/paid`, {})).status, 403, 'no paying');
  }
  assert.ok(!(await h.query("SELECT * FROM staff_audit_logs WHERE new LIKE '%Roblox user%'")).length, 'the audit log leaves payment details out');

  // Administrators see it all, confirm, and the payment is recorded once.
  const detail = await admin.get(`/event/winners/${first}`);
  assert.ok(detail.html.includes('Roblox user Winner1') && detail.html.includes('Mark as paid') && detail.html.includes('role="dialog"'));
  assert.ok((await admin.get('/event/winners')).html.includes(`/event/winners/${first}`));
  assert.equal((await admin.post(`/event/winners/${first}/paid`, {}, { csrf: false })).status, 403);
  assert.equal(flashOf(await admin.post(`/event/winners/${first}/paid`, {})), 'Marked as paid.');
  const paid = await one(h, 'SELECT * FROM event_winners WHERE id=?', [first]);
  assert.deepEqual([paid.payment_status, paid.paid_by, paid.paid_by_name], ['paid', admin.id, 'Ada']);
  assert.equal(flashOf(await admin.post(`/event/winners/${first}/paid`, {})), 'This winner is already marked as paid.');
  assert.deepEqual((await h.query('SELECT action FROM winner_payments WHERE winner_row=? ORDER BY id', [first])).map(r => r.action), ['logged', 'marked_paid']);
  // Unpaid first, paid last.
  const order = (await member.get('/event/winners')).html;
  assert.ok(order.lastIndexOf('Paid</span>') > order.lastIndexOf('Unpaid</span>'));
  // History can't be rewritten even directly in the database.
  await assert.rejects(h.client.execute("UPDATE event_winners SET payment_status='unpaid'"), /already marked as paid/);
  await assert.rejects(h.client.execute('DELETE FROM winner_payments'), /cannot be deleted/);
  await assert.rejects(h.client.execute("UPDATE winner_payments SET actor_name='x'"), /cannot be changed/);
  await assert.rejects(h.client.execute('DELETE FROM event_winners'), /never deleted/);
});

test('the blog: review before publishing, then public under the author’s name', async () => {
  const { h, trial, senior, head } = await team();
  const post = { title: 'How we run Build-off', cover_url: 'https://example.com/cover.png', content: '# Hello\n\nWe **love** building.\n\n<script>alert(1)</script>', then: 'submit' };
  assert.equal(flashOf(await trial.post('/event/blog/new', { ...post, cover_url: 'http://example.com/c.png' })), 'The cover image must be a full link starting with https://.');
  assert.equal(flashOf(await trial.post('/event/blog/new', { ...post, title: ' ' })), 'The title is required.');
  assert.equal(flashOf(await trial.post('/event/blog/new', { ...post, then: 'save' })), 'Draft saved.');
  const id = (await one(h, 'SELECT id FROM blog_posts')).id;
  const publicGet = path => h.request(path);
  assert.equal((await publicGet('/blogs')).status, 200);
  assert.ok(!(await (await publicGet('/blogs')).text()).includes('How we run Build-off'), 'drafts are not public');
  assert.equal((await publicGet(`/blogs/how-we-run-build-off-${id}`)).status, 404);

  assert.equal(flashOf(await trial.post(`/event/blog/${id}/submit`, {})), 'Sent for review.');
  assert.equal((await trial.post(`/event/blog/${id}/approve`, {})).status, 403);
  assert.equal((await publicGet(`/blogs/how-we-run-build-off-${id}`)).status, 404, 'submitted is not public');
  assert.ok((await senior.get(`/event/blog/${id}`)).html.includes('<h1>Hello</h1>') && !(await senior.get(`/event/blog/${id}`)).html.includes('<script>alert'));

  // Denied once, fixed, approved.
  assert.equal(flashOf(await senior.post(`/event/blog/${id}/deny`, {})), 'The reason is required.');
  await senior.post(`/event/blog/${id}/deny`, { reason: 'Needs a clearer intro.' });
  assert.ok((await trial.get('/notifications')).text.includes('Needs a clearer intro.'));
  await trial.post(`/event/blog/${id}/edit`, { ...post, content: '# Hello\n\nA clearer intro.', then: 'submit' });
  assert.equal(flashOf(await senior.post(`/event/blog/${id}/approve`, {})), 'Post published.');
  const row = await one(h, 'SELECT * FROM blog_posts');
  assert.deepEqual([row.status, row.slug], ['published', `how-we-run-build-off-${id}`]);
  assert.deepEqual((await h.query('SELECT action FROM blog_approvals ORDER BY id')).map(r => r.action), ['submitted', 'denied', 'submitted', 'approved']);
  assert.ok((await h.query('SELECT content FROM blog_approvals ORDER BY id')).some(r => r.content.includes('<script>')), 'every version is kept');

  const index = await (await publicGet('/blogs')).text();
  assert.ok(index.includes('How we run Build-off') && index.includes('By Tessa') && index.includes(`/blogs/how-we-run-build-off-${id}`));
  const pub = await publicGet(`/blogs/how-we-run-build-off-${id}`);
  const html = await pub.text();
  assert.equal(pub.status, 200);
  assert.ok(html.includes('A clearer intro.') && html.includes('By Tessa') && html.includes('https://example.com/cover.png'));
  assert.match(pub.headers.get('content-security-policy'), /img-src 'self' data: https:;/);
  assert.equal((await publicGet('/blogs/..%2Fetc')).status, 404);
  assert.equal((await publicGet('/blogs/nope')).status, 404);
  assert.doesNotMatch(index, /noindex/); assert.match(await (await publicGet('/blogs/nope')).text(), /noindex/);
  assert.ok(!(await (await publicGet('/')).text()).includes('staff.devlounge'), 'the public site never links the staff portal');

  // Only reviewers unpublish, and the post and its history stay on file.
  assert.equal((await trial.post(`/event/blog/${id}/unpublish`, {})).status, 403);
  await head.post(`/event/blog/${id}/unpublish`, {});
  assert.equal((await publicGet(`/blogs/how-we-run-build-off-${id}`)).status, 404);
  assert.equal((await one(h, 'SELECT status FROM blog_posts')).status, 'archived');
  // Reviewing your own post isn't possible.
  await senior.post('/event/blog/new', { title: 'Mine', content: 'x', then: 'submit' });
  const mine = (await one(h, 'SELECT id FROM blog_posts WHERE author_id=?', [senior.id])).id;
  assert.equal(flashOf(await senior.post(`/event/blog/${mine}/approve`, {})), 'You can’t review your own post.');
});

test('Approval: one place for ideas, QOTDs and posts, and never for your own', async () => {
  const { h, trial, member, senior, admin, mod } = await team();
  await trial.post('/event/events/new', proposal());
  await trial.post('/event/qotds/new', { question: 'Best snack?', then: 'submit' });
  await trial.post('/event/blog/new', { title: 'T', content: 'c', then: 'submit' });
  await senior.post('/event/qotds/new', { question: 'My own question', then: 'submit' });
  for (const who of [trial, member, mod]) assert.equal((await who.get('/event/approval')).status, 403);
  const ev = await senior.get('/event/approval');
  assert.ok(ev.text.includes('Build-off') && ev.text.includes('Event Ideas (1)') && ev.text.includes('QOTDs (2)') && ev.text.includes('Blog Posts (1)'));
  const qs = await senior.get('/event/approval?tab=qotds');
  assert.ok(qs.text.includes('Best snack?') && qs.text.includes('Your own, someone else decides'));
  const qid = (await one(h, "SELECT id FROM qotds WHERE question='Best snack?'")).id;
  assert.ok(qs.html.includes(`action="/event/qotds/${qid}/approve"`));
  const approved = await senior.post(`/event/qotds/${qid}/approve`, { return: '/event/approval?tab=qotds' });
  assert.equal(approved.headers.get('location'), '/event/approval?tab=qotds');
  assert.ok(!(await senior.get('/event/approval?tab=qotds')).text.includes('Best snack?'));
  assert.ok((await admin.get('/event/approval?tab=blogs')).text.includes('By Tessa'));
  assert.equal((await senior.post(`/event/qotds/${qid}/approve`, { return: 'https://evil.example' })).status, 303);
  assert.ok(!(await senior.post(`/event/events/1/deny`, { reason: 'x', return: '//evil.example' })).headers.get('location').startsWith('//'), 'no open redirects');
});
