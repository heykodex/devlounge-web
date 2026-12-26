import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, d, BASE, R, flashOf, visible } from './dash-harness.mjs';
import { USERS, PNG } from './harness.mjs';

const APPEAL = 'https://appeal.devlounge.cc';
const ENV = { BOT_API_URL: 'https://bot.test', STAFF_API_SECRET: 'dash-secret' };
const TRIAL = [BASE, d('MODERATOR', 'TRIAL')], BASEMOD = [BASE, d('MODERATOR', 'BASE')], SENIOR = [BASE, d('MODERATOR', 'SENIOR')], HEAD = [BASE, d('MODERATOR', 'HEAD')];
const ADMIN = [BASE, R.access.ADMINISTRATOR], EVENT = [BASE, d('EVENT_ORGANIZER', 'BASE')];
const pairs = res => res.headers.getSetCookie().map(c => c.split(';')[0]);
const flash = res => { const raw = pairs(res).find(c => c.startsWith('__Host-appeal_flash=') && !c.endsWith('=')); return raw ? JSON.parse(decodeURIComponent(raw.slice(20))).m : null; };
const ticketIn = res => res.headers.get('location')?.match(/\/ticket\/(AP-[A-Z0-9]{8})/)?.[1];

/** A member signed in on the appeal host. */
async function member(h, key = 'troll') {
  h.discord.oauthUser = { id: USERS[key][0], username: USERS[key][1], avatar: null };
  const start = await h.request(`${APPEAL}/auth/discord`);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const done = await h.request(`${APPEAL}/auth/callback?code=abc&state=${state}`, { cookie: pairs(start).join('; ') });
  const m = { id: USERS[key][0], cookie: pairs(done).filter(c => !c.endsWith('=')).join('; '), csrf: null };
  m.get = async (path, init = {}) => {
    const res = await h.request(`${APPEAL}${path}`, { cookie: m.cookie, ...init });
    const html = await res.clone().text();
    m.csrf = html.match(/name="csrf" value="([a-f0-9]+)"/)?.[1] ?? m.csrf;
    return Object.assign(res, { html, text: visible(html) });
  };
  m.post = async (path, fields = {}, { csrf = true, headers = {} } = {}) => {
    if (!m.csrf) await m.get('/my-appeals');
    const body = fields instanceof FormData ? fields : new URLSearchParams(fields);
    if (csrf) body.set('csrf', m.csrf);
    const res = await h.request(`${APPEAL}${path}`, { method: 'POST', cookie: m.cookie, headers: fields instanceof FormData ? headers : { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body });
    return Object.assign(res, { flash: flash(res), html: await res.clone().text() });
  };
  await m.get('/my-appeals');
  return m;
}
const fd = fields => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };

/** A world with a member who has a ban, and a ticket for it. */
async function scene({ staff = true } = {}) {
  const w = await world(ENV);
  const rec = await w.h.seed({ action: 'ban', target: 'troll', reason: 'Raiding', evidence: [] });
  const troll = await member(w.h);
  const f = fd({ reason: 'I was not part of the raid and can show it clearly.', context: 'I was asleep.', evidence_links: 'https://example.com/proof' });
  f.append('images', new File([PNG], 'shot.png', { type: 'image/png' }));
  const res = await troll.post(`/appeal/ban/${rec.id}`, f);
  const id = ticketIn(res);
  return { ...w, rec, troll, id, res };
}
const staffAs = async (w, ...list) => { const out = []; let n = 20; for (const [name, ...roles] of list) out.push(await w.as(n++, name, ...roles)); return out; };

test('a member signs in, sees only their own actions, and submits an appeal with evidence', async () => {
  const w = await world(ENV);
  const mine = await w.h.seed({ action: 'ban', target: 'troll', reason: 'Raiding', evidence: [] });
  const theirs = await w.h.seed({ action: 'ban', target: 'other', reason: 'Someone else’s ban', evidence: [] });
  const lifted = await w.h.seed({ action: 'warn', target: 'troll', reason: 'Old', status: 'revoked', evidence: [] });
  const anon = await w.h.request(`${APPEAL}/appeal/ban`);
  assert.equal(anon.status, 303);
  assert.ok(anon.headers.get('location').startsWith('/auth/discord'));
  const troll = await member(w.h);
  const list = await troll.get('/appeal/ban');
  assert.ok(list.html.includes(mine.id) && !list.html.includes(theirs.id) && list.text.includes('Raiding') && !list.text.includes('Someone else'));
  assert.equal((await troll.get('/appeal/warn')).html.includes(lifted.id), false, 'a lifted warning is not appealable');
  assert.equal((await troll.get(`/appeal/ban/${theirs.id}`)).status, 404, 'cannot open someone else’s record');
  assert.equal((await troll.post(`/appeal/ban/${theirs.id}`, fd({ reason: 'x'.repeat(30) }))).status, 404);
  assert.equal((await troll.get(`/appeal/mute/${mine.id}`)).status, 404, 'the wrong category');

  const short = await troll.post(`/appeal/ban/${mine.id}`, fd({ reason: 'too short' }));
  assert.ok(short.html.includes('at least 20 characters'));
  const f = fd({ reason: 'I was not part of the raid and can show it clearly.', evidence_links: 'http://insecure.example\n' });
  assert.ok((await troll.post(`/appeal/ban/${mine.id}`, f)).html.includes('https://'), 'http links are refused');
  const fake = fd({ reason: 'I was not part of the raid and can show it clearly.' });
  fake.append('images', new File(['<script>alert(1)</script>'], 'x.png', { type: 'image/png' }));
  assert.ok((await troll.post(`/appeal/ban/${mine.id}`, fake)).html.includes('PNG, JPEG, WebP or GIF'), 'images are checked by content, not name');

  const ok = fd({ reason: 'I was not part of the raid and can show it clearly.', context: 'Asleep.', evidence_links: 'https://example.com/proof' });
  ok.append('images', new File([PNG], 'shot.png', { type: 'image/png' }));
  const res = await troll.post(`/appeal/ban/${mine.id}`, ok), id = ticketIn(res);
  assert.match(id, /^AP-[A-HJ-NP-Z2-9]{8}$/);
  const page = await troll.get(`/ticket/${id}`);
  assert.ok(page.text.includes('Raiding') && page.text.includes('I was not part of the raid') && page.text.includes('https://example.com/proof') && page.html.includes('/evidence/'));
  assert.ok(page.html.includes('Open'), 'starts as Open');
  const img = await troll.get(page.html.match(/src="(\/ticket\/[^"]+\/evidence\/[a-f0-9]{32})"/)[1]);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal(img.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  // one appeal per action
  assert.ok((await troll.get(`/appeal/ban/${mine.id}`)).headers.get('location')?.includes(id));
  assert.equal((await troll.get('/appeal/ban')).html.includes(`/appeal/ban/${mine.id}"`), false);
  assert.ok((await troll.get('/my-appeals')).text.includes(id));
  // another member can’t read it, and can’t tell it exists
  const other = await member(w.h, 'other');
  assert.equal((await other.get(`/ticket/${id}`)).status, 404);
  assert.equal((await other.get(`/ticket/${id}/poll`)).status, 404);
  assert.equal((await other.post(`/ticket/${id}/reply`, { body: 'hi' })).status, 404);
  assert.ok(!(await other.get('/my-appeals')).text.includes(id));
});

test('new tickets reach moderators, and nothing is invented', async () => {
  const w = await world(ENV);
  const [tris, mia] = await staffAs(w, ['Tris', ...TRIAL], ['Mia', ...BASEMOD]);
  assert.ok(!(await tris.get('/mod/appeals/ban')).html.includes('<table'));
  const rec = await w.h.seed({ action: 'mute', target: 'troll', duration: 3600, evidence: [] });
  const troll = await member(w.h);
  const id = ticketIn(await troll.post(`/appeal/mute/${rec.id}`, fd({ reason: 'It was a joke that got misread, sorry.' })));
  for (const who of [tris, mia]) {
    const list = await who.get('/mod/appeals/mute');
    assert.ok(list.html.includes(id) && list.text.includes('troll') && list.text.includes(USERS.troll[0]) && list.text.includes('Unclaimed'));
    assert.ok(!(await who.get('/mod/appeals/ban')).html.includes(id), 'sorted into the right section');
    assert.ok((await who.get('/notifications')).html.includes(id), 'notified');
  }
  assert.ok((await tris.get(`/mod/appeals/mute?q=${USERS.troll[0]}`)).html.includes(id));
  assert.ok((await tris.get('/mod/appeals/mute?q=nobody')).text.includes('No tickets match'));
  assert.ok(!(await tris.get('/mod/appeals/mute?status=closed')).html.includes(id));
});

test('a claimed ticket is private: other moderators cannot see, search, open, evidence, or act on it', async () => {
  const w = await scene();
  const [tris, mia, sam, hedda, ada, eve] = await staffAs(w, ['Tris', ...TRIAL], ['Mia', ...BASEMOD], ['Sam', ...SENIOR], ['Hedda', ...HEAD], ['Ada', ...ADMIN], ['Eve', ...EVENT]);
  const { id } = w, path = `/mod/appeals/t/${id}`;
  assert.ok((await mia.get(path)).html.includes(id), 'unclaimed tickets are open to every moderator');
  const claimed = await tris.post(`${path}/claim`);
  assert.equal(flashOf(claimed), 'You claimed this ticket. It’s now private to you and senior moderators.');
  assert.ok((await tris.get(path)).html.includes('Claimed'));

  // Mia: no list entry, no count, no search hit, 403 on the page, the evidence file and every action.
  const list = await mia.get('/mod/appeals/ban');
  assert.ok(!list.html.includes(id) && !list.html.includes('<table'));
  assert.ok(!(await mia.get(`/mod/appeals/ban?q=${id}`)).html.includes('<table'));
  assert.ok(!(await mia.get(`/mod/appeals/ban?q=troll`)).html.includes('<table'));
  assert.ok(list.text.includes('All 0'), 'the count does not leak');
  assert.equal((await mia.get(path)).status, 403);
  const evidenceId = (await w.h.query('SELECT id FROM appeal_evidence WHERE kind=?', ['image']))[0].id;
  assert.equal((await mia.get(`${path}/evidence/${evidenceId}`)).status, 403);
  for (const [action, fields] of [['claim', {}], ['release', {}], ['message', { body: 'hello' }], ['close', {}], ['reopen', {}], ['reassign', { assignee: mia.id }], ['decide', { decision: 'rejected', explanation: 'no' }]]) {
    const res = await mia.post(`${path}/${action}`, fields);
    assert.equal(res.status, 403, `${action} must be refused`);
  }
  const state = (await w.h.query('SELECT status, assigned_to, decision FROM appeal_tickets WHERE id=?', [id]))[0];
  assert.deepEqual({ ...state }, { status: 'claimed', assigned_to: tris.id, decision: null }, 'nothing changed');
  assert.equal(Number((await w.h.query("SELECT COUNT(*) n FROM appeal_messages WHERE author_type='staff'"))[0].n), 0);
  assert.ok(Number((await w.h.query("SELECT COUNT(*) n FROM appeal_audit_logs WHERE action='access.denied'"))[0].n) >= 8, 'attempts are logged');
  assert.ok(!(await mia.get('/notifications')).html.includes('Reply on'), 'no leaks through notifications');

  // Senior, Head, admin and the assignee keep access. People without a moderator rank do not get in.
  for (const who of [tris, sam, hedda, ada]) assert.ok((await who.get(path)).html.includes(id), `${who.name} can open it`);
  for (const who of [sam, hedda, ada]) assert.ok((await who.get('/mod/appeals/ban')).html.includes(id), `${who.name} sees it listed`);
  assert.equal((await eve.get(path)).status, 403);
  assert.equal((await eve.get('/mod/appeals/ban')).status, 403);
  // invalid ids and missing tickets
  assert.equal((await tris.get('/mod/appeals/t/AP-ZZZZZZZZ')).status, 404);
  assert.equal((await tris.get('/mod/appeals/t/nope')).status, 404);
  assert.equal((await tris.get('/mod/appeals/xyz')).status, 404);
});

test('ordinary moderators must claim before replying; the conversation reaches the member by portal and DM', async () => {
  const w = await scene();
  const [tris, mia, sam] = await staffAs(w, ['Tris', ...TRIAL], ['Mia', ...BASEMOD], ['Sam', ...SENIOR]);
  const { id, troll } = w, path = `/mod/appeals/t/${id}`;
  assert.equal((await tris.post(`${path}/message`, { body: 'Hi' })).status, 403, 'must claim first');
  await tris.post(`${path}/claim`);
  assert.equal(flashOf(await mia.post(`${path}/claim`)), null);
  assert.equal(flashOf(await tris.post(`${path}/message`, { body: '   ' })), 'Your message is required.');
  assert.equal(flashOf(await tris.post(`${path}/message`, { body: 'Can you tell us where you were?' })), 'Message sent.');
  assert.ok((await tris.get(path)).html.includes('awaiting') || (await tris.get(path)).text.includes('Awaiting user'));

  assert.match((await troll.get('/my-appeals')).text, /\d+ new/, 'unread shows before it is opened');
  const page = await troll.get(`/ticket/${id}`);
  assert.ok(page.text.includes('Can you tell us where you were?') && page.text.includes('DevLounge Moderation') && !page.text.includes('Tris'), 'moderator names are not shown to the member');
  assert.ok(page.text.includes('Awaiting user'));
  const dm = w.h.discord.dms.at(-1);
  assert.equal(dm.to, USERS.troll[0]);
  assert.ok(dm.embeds[0].description.includes(`${APPEAL}/ticket/${id}`) && !JSON.stringify(dm).includes('where you were'), 'the DM links, and does not copy the message');
  assert.ok((await w.h.query('SELECT dm_delivered_at FROM appeal_notifications WHERE kind=?', ['appeal.reply']))[0].dm_delivered_at != null);

  const reply = await troll.post(`/ticket/${id}/reply`, { body: 'I was at school, here is my timetable.' });
  assert.equal(flash(reply), 'Reply sent.');
  assert.ok((await tris.get(path)).text.includes('I was at school') && (await tris.get(path)).text.includes('Awaiting staff'));
  assert.ok((await tris.get('/notifications')).html.includes(`Reply on ${id}`), 'the assignee is told');
  assert.ok(!(await mia.get('/notifications')).html.includes(`Reply on ${id}`), 'unrelated moderators are not');
  assert.ok((await sam.get(path)).html.includes('I was at school'), 'seniors can read it');
  assert.equal(flashOf(await sam.post(`${path}/message`, { body: 'Senior here, thanks.' })), 'Message sent.', 'seniors can act without claiming');

  const poll = await (await troll.get(`/ticket/${id}/poll?after=0`)).json();
  assert.equal(poll.messages.length, 3);
  assert.equal((await (await troll.get(`/ticket/${id}/poll?after=${poll.messages[1].id}`)).json()).messages.length, 1);
  // no way to edit or delete
  for (const bad of ['edit', 'delete']) assert.equal((await troll.post(`/ticket/${id}/${bad}`, { body: 'x' })).status, 404);
  assert.equal((await troll.post(`/ticket/${id}/reply`, { body: 'x' }, { csrf: false })).status, 403, 'csrf');
  assert.equal((await troll.post(`/ticket/${id}/reply`, { body: 'x' }, { headers: { origin: 'https://evil.example' } })).status, 403, 'origin');
});

test('a failed Discord DM is kept and retried; the portal notification is never lost', async () => {
  const w = await scene();
  const [tris] = await staffAs(w, ['Tris', ...TRIAL]);
  const path = `/mod/appeals/t/${w.id}`;
  await tris.post(`${path}/claim`);
  w.h.discord.failures.set('POST /users/@me/channels', { status: 500, code: 0 });
  assert.equal(flashOf(await tris.post(`${path}/message`, { body: 'Ping' })), 'Message sent.');
  const row = (await w.h.query('SELECT * FROM appeal_notifications WHERE kind=?', ['appeal.reply']))[0];
  assert.equal(row.dm_delivered_at, null);
  assert.ok((await w.troll.get('/my-appeals')).text.includes('new'));
  w.h.discord.failures.clear();
  w.h.advance(600);
  await w.h.cron();
  assert.ok((await w.h.query('SELECT dm_delivered_at FROM appeal_notifications WHERE kind=?', ['appeal.reply']))[0].dm_delivered_at != null);
  // a member with closed DMs is not retried forever
  w.h.discord.closedDms.add(USERS.troll[0]);
  await tris.post(`${path}/message`, { body: 'Again' });
  const n = (await w.h.query("SELECT dm_attempts FROM appeal_notifications WHERE kind='appeal.reply' ORDER BY id DESC"))[0];
  assert.equal(Number(n.dm_attempts), 5);
});

test('closing keeps the conversation, blocks replies, and only a senior can reopen', async () => {
  const w = await scene();
  const [tris, sam] = await staffAs(w, ['Tris', ...TRIAL], ['Sam', ...SENIOR]);
  const { id, troll } = w, path = `/mod/appeals/t/${id}`;
  await tris.post(`${path}/claim`);
  await tris.post(`${path}/message`, { body: 'Question one' });
  assert.equal(flashOf(await tris.post(`${path}/close`, { closing: 'No answer, closing for now.' })), 'Ticket closed.');
  const page = await troll.get(`/ticket/${id}`);
  assert.ok(page.text.includes('Question one') && page.text.includes('This ticket is closed') && page.text.includes('No answer, closing for now.'));
  assert.ok(!page.html.includes('action="/ticket/' + id + '/reply"'));
  assert.equal(flash(await troll.post(`/ticket/${id}/reply`, { body: 'Wait!' })), 'This ticket is closed, so it can’t take new replies.');
  assert.equal(flashOf(await tris.post(`${path}/message`, { body: 'x' })), 'This ticket is closed or was reassigned, so the message wasn’t sent.');
  assert.equal((await tris.post(`${path}/reopen`)).status, 403, 'a trial moderator cannot reopen');
  assert.ok(!(await tris.get(path)).html.includes('action="' + path + '/reopen"'));
  assert.ok((await tris.get('/mod/appeals/ban?status=closed')).html.includes(id));

  assert.equal(flashOf(await sam.post(`${path}/reopen`)), 'Ticket reopened.');
  const t = (await w.h.query('SELECT * FROM appeal_tickets WHERE id=?', [id]))[0];
  assert.equal(t.status, 'claimed');
  assert.equal(t.closed_by_name, 'Tris', 'the earlier closure is kept');
  assert.equal(t.reopened_by_name, 'Sam');
  assert.equal(Number(t.reopen_count), 1);
  const again = await troll.get(`/ticket/${id}`);
  assert.ok(again.text.includes('Question one') && again.text.includes('reopened') && again.html.includes('/reply"'));
  assert.ok(w.h.discord.dms.some(m => m.embeds[0].title.includes('reopened')));
});

test('deciding: rejection needs a reason; lifting needs rank, confirmation and the DevLounge bot; nothing happens silently', async () => {
  const w = await scene();
  const [tris, ada] = await staffAs(w, ['Tris', ...TRIAL], ['Ada', ...ADMIN]);
  const { id, troll, rec } = w, path = `/mod/appeals/t/${id}`;
  await tris.post(`${path}/claim`);
  assert.equal(flashOf(await tris.post(`${path}/decide`, { decision: 'rejected' })), 'An explanation is required.');
  assert.equal(flashOf(await tris.post(`${path}/decide`, { decision: 'accepted', outcome: 'removed', explanation: 'Fair enough' })), 'Tick the confirmation box to let the DevLounge bot lift the action.');
  assert.equal(w.h.discord.botCalls.length, 0, 'nothing was sent to the DevLounge bot');
  // a refusal from the DevLounge bot records nothing
  w.h.discord.botReply = () => Response.json({ ok: false, error: 'You can only edit records you issued or ones from lower ranks.' }, { status: 422 });
  assert.equal(flashOf(await tris.post(`${path}/decide`, { decision: 'accepted', outcome: 'removed', confirm_lift: 'on', explanation: 'ok' })), 'You can only edit records you issued or ones from lower ranks.');
  assert.equal((await w.h.query('SELECT decision FROM appeal_tickets WHERE id=?', [id]))[0].decision, null);
  assert.equal(Number((await w.h.query('SELECT COUNT(*) n FROM appeal_decisions'))[0].n), 0);

  w.h.discord.botReply = () => Response.json({ ok: true, modlogId: rec.id, dm: true });
  assert.equal(flashOf(await tris.post(`${path}/decide`, { decision: 'accepted', outcome: 'removed', confirm_lift: 'on', explanation: 'Evidence checks out.', close: 'on' })), 'Decision recorded and the ban was lifted.');
  const call = w.h.discord.botCalls.at(-1).body;
  assert.equal(call.kind, 'edit'); assert.equal(call.revoke, true); assert.equal(call.modlogId, rec.id); assert.equal(call.action, 'ban'); assert.equal(call.actor.id, tris.id);
  const t = (await w.h.query('SELECT * FROM appeal_tickets WHERE id=?', [id]))[0];
  assert.equal(t.status, 'closed'); assert.equal(t.decision, 'accepted');
  const dec = (await w.h.query('SELECT * FROM appeal_decisions'))[0];
  assert.deepEqual([dec.decision, dec.outcome, dec.decided_by_name, dec.explanation], ['accepted', 'removed', 'Tris', 'Evidence checks out.']);
  const page = await troll.get(`/ticket/${id}`);
  assert.ok(page.text.includes('Appeal accepted') && page.text.includes('Your ban has been removed') && page.text.includes('Evidence checks out.'));
  assert.ok(w.h.discord.dms.some(m => m.embeds[0].title === 'Your appeal was accepted'));
  assert.equal(flashOf(await tris.post(`${path}/decide`, { decision: 'rejected', explanation: 'again' })), 'This ticket is closed. A senior moderator can reopen it.');
  assert.ok((await tris.get(path)).text.includes('Accepted'));
});

test('an administrator without a moderator rank can review but cannot lift a ban; rejections need no bot', async () => {
  const w = await scene();
  const [ada] = await staffAs(w, ['Ada', ...ADMIN]);
  const path = `/mod/appeals/t/${w.id}`;
  assert.equal(flashOf(await ada.post(`${path}/claim`)), 'You claimed this ticket. It’s now private to you and senior moderators.');
  assert.equal(flashOf(await ada.post(`${path}/decide`, { decision: 'accepted', outcome: 'removed', confirm_lift: 'on' })), 'Your role can’t lift moderation actions. Accept without changing the record, or ask a moderator with that permission.');
  assert.equal(w.h.discord.botCalls.length, 0);
  assert.equal(flashOf(await ada.post(`${path}/decide`, { decision: 'rejected', explanation: 'The evidence does not match the logs.' })), 'Decision recorded.');
  assert.equal(w.h.discord.botCalls.length, 0);
  assert.ok((await w.troll.get(`/ticket/${w.id}`)).text.includes('Appeal rejected'));
  assert.ok((await w.troll.get(`/ticket/${w.id}`)).text.includes('The evidence does not match the logs.'));
});

test('seniors can reassign to a current moderator; the new assignee is told and the old one loses access', async () => {
  const w = await scene();
  const [tris, mia, sam, eve] = await staffAs(w, ['Tris', ...TRIAL], ['Mia', ...BASEMOD], ['Sam', ...SENIOR], ['Eve', ...EVENT]);
  const path = `/mod/appeals/t/${w.id}`;
  await tris.post(`${path}/claim`);
  assert.equal((await tris.post(`${path}/reassign`, { assignee: mia.id })).status, 403, 'an ordinary moderator cannot reassign');
  assert.equal(flashOf(await sam.post(`${path}/reassign`, { assignee: eve.id })), 'That person isn’t a moderator right now.');
  assert.equal(flashOf(await sam.post(`${path}/reassign`, { assignee: mia.id })), 'Reassigned to Mia.');
  assert.ok((await mia.get(path)).html.includes(w.id));
  assert.equal((await tris.get(path)).status, 403, 'the previous assignee no longer has it');
  assert.ok((await mia.get('/notifications')).html.includes('assigned to you'));
  assert.equal(flashOf(await mia.post(`${path}/release`)), 'Ticket released. Other moderators can claim it.');
  assert.ok((await tris.get(path)).html.includes(w.id), 'unclaimed again, so everyone can see it');
  assert.equal(Number((await w.h.query('SELECT COUNT(*) n FROM appeal_assignments'))[0].n), 3);
});

test('history is immutable at the database level', async () => {
  const w = await scene();
  const [tris] = await staffAs(w, ['Tris', ...TRIAL]);
  const path = `/mod/appeals/t/${w.id}`;
  await tris.post(`${path}/claim`); await tris.post(`${path}/message`, { body: 'x' }); await tris.post(`${path}/decide`, { decision: 'rejected', explanation: 'no' });
  for (const sql of [
    'UPDATE appeal_messages SET body=\'x\'', 'DELETE FROM appeal_messages', 'UPDATE appeal_audit_logs SET action=\'x\'', 'DELETE FROM appeal_audit_logs',
    'UPDATE appeal_decisions SET explanation=\'x\'', 'DELETE FROM appeal_decisions', 'UPDATE appeal_evidence SET url=\'x\'', 'DELETE FROM appeal_evidence',
    'UPDATE appeal_assignments SET kind=\'claim\'', 'DELETE FROM appeal_assignments', 'DELETE FROM appeal_tickets', "UPDATE appeal_tickets SET reason='changed'", "UPDATE appeal_tickets SET user_discord_id='1'",
  ]) await assert.rejects(w.h.query(sql), /cannot|Cannot/, sql);
  await w.h.query("UPDATE appeal_tickets SET updated_at=updated_at"); // status fields stay writable
});

test('the portal is isolated: own sessions, own host, no cross-use of cookies', async () => {
  const w = await scene();
  assert.equal((await w.h.request(`${APPEAL}/my-appeals`, { cookie: w.troll.cookie.replace('appeal', 'staff') })).status, 303);
  assert.equal((await w.h.request(`${APPEAL}/mod/appeals/ban`, { cookie: w.troll.cookie })).status, 404);
  const [tris] = await staffAs(w, ['Tris', ...TRIAL]);
  assert.equal((await w.h.request(`${APPEAL}/my-appeals`, { cookie: tris.cookie })).status, 303, 'a staff session does not open the member portal');
  assert.equal((await w.h.request(`https://staff.devlounge.cc/mod/appeals/ban`, { cookie: w.troll.cookie })).status, 200, 'a member cookie on the staff host is just the login page');
  const res = await w.troll.get('/');
  const csp = res.headers.get('content-security-policy');
  assert.ok(csp.includes("script-src 'self'") && !csp.includes('unsafe-inline'));
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal((await w.h.request(`${APPEAL}/appeals.css`)).status, 200);
  assert.equal((await w.h.request(`${APPEAL}/package.json`)).status, 404, 'only listed static files are served');
  // messages are escaped
  await w.troll.post(`/ticket/${w.id}/reply`, { body: '<img src=x onerror=alert(1)>' });
  assert.ok(!(await w.troll.get(`/ticket/${w.id}`)).html.includes('<img src=x'));
});

test('the sign-in state is single use and only valid for the appeal host', async () => {
  const w = await world(ENV);
  w.h.discord.oauthUser = { id: USERS.troll[0], username: 'troll', avatar: null };
  const start = await w.h.request(`${APPEAL}/auth/discord`);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  assert.equal(new URL(start.headers.get('location')).searchParams.get('redirect_uri'), `${APPEAL}/auth/callback`);
  const jar = pairs(start).join('; ');
  const site = await w.h.request(`/auth/callback?code=abc&state=${state}`, { cookie: jar.replace('appeal_state', 'dl_state') });
  assert.notEqual(site.status, 303, 'the website cannot use an appeal sign-in');
  assert.equal((await w.h.request(`${APPEAL}/auth/callback?code=abc&state=${state}`, { cookie: jar })).status, 303);
  assert.equal((await w.h.request(`${APPEAL}/auth/callback?code=abc&state=${state}`, { cookie: jar })).status, 400, 'used once');
});
