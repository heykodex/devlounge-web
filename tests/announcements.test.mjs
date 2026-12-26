import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, d, BASE, R, config } from './dash-harness.mjs';

const DH = R.access.DEPARTMENT_HEAD, CHANNEL = '710000000000000001', SUPPORT_ROLE = '710000000000000009';
const TRIAL_SUPPORT = '710000000000000010';
const staffConfig = { ...config, departments: { ...config.departments, SUPPORT: { TRIAL: TRIAL_SUPPORT } }, channels: { event: CHANNEL, 'event-trial': CHANNEL, training: CHANNEL, support: CHANNEL, moderator: 'CONFIGURE_CHANNEL_ID' } };
const start = () => world({}, { staffConfig });
const sent = w => w.h.discord.calls.filter(c => c.method === 'POST' && c.path === `/channels/${CHANNEL}/messages`);
const support = (w, type, id) => w.h.query("INSERT INTO staff_teams VALUES (?,?,'support','test',0)", [type, id]);
const url = team => `/team/${team}/announcements`;

test('a Department Head announces to their own team, with only the pings they chose', async () => {
  const w = await start();
  const lead = await w.as(1, 'Lena', BASE, DH, d('EVENT_ORGANIZER', 'BASE')), trial = await w.as(2, 'Tim', BASE, d('EVENT_ORGANIZER', 'TRIAL')), mod = await w.as(3, 'Mo', BASE, d('MODERATOR', 'BASE'));
  assert.doesNotMatch((await lead.get(url('event'))).html, /value="TRIAL"/, 'trials can’t read this one, so they aren’t pinged for it');
  const res = await lead.post(url('event-trial'), { title: 'Polls <b>', body: 'Make one every day @everyone', ping: 'TRIAL' });
  assert.match(res.flash, /posted/);
  const [msg] = sent(w);
  assert.equal(msg.body.content, `<@&${d('EVENT_ORGANIZER', 'TRIAL')}>`);
  assert.deepEqual(msg.body.allowed_mentions, { parse: [], roles: [d('EVENT_ORGANIZER', 'TRIAL')], users: [] });
  const seen = await trial.get(url('event-trial'));
  assert.match(seen.text, /Make one every day/); assert.match(seen.text, /for Trials/); assert.doesNotMatch(seen.html, /Polls <b>/); assert.doesNotMatch(seen.html, /name="title"/);
  assert.match((await trial.get('/notifications')).text, /Event Team trials: Polls/);
  assert.doesNotMatch((await mod.get('/notifications')).text, /Polls/);
  assert.equal((await mod.get(url('event'))).status, 403);
  assert.equal((await trial.post(url('event'), { title: 'x', body: 'y' })).status, 403);
  assert.equal((await lead.post(url('moderator'), { title: 'x', body: 'y' })).status, 403);
  for (const t of ['nope', 'constructor', '__proto__']) assert.equal((await lead.get(url(t))).status, 403, t);
});

test('one at a time: a double click pings once, and pings that don’t exist are ignored', async () => {
  const w = await start(), lead = await w.as(1, 'Lena', BASE, DH, d('EVENT_ORGANIZER', 'BASE'));
  await Promise.all([1, 2].map(() => lead.post(url('event'), { title: 'Hi', body: 'there', ping: 'HEAD' })));
  assert.equal(sent(w).length, 1); assert.equal(sent(w)[0].body.content, undefined);
  w.h.advance(121);
  await lead.post(url('event'), { title: 'Hi', body: 'again' }); assert.equal(sent(w).length, 2);
});

test('without a channel it stays in the portal; if Discord refuses, it is kept and can be sent again', async () => {
  const w = await start(), head = await w.as(1, 'Hana', BASE, d('MODERATOR', 'HEAD')), lead = await w.as(2, 'Lena', BASE, DH, d('EVENT_ORGANIZER', 'BASE'));
  assert.match((await head.get(url('moderator'))).text, /has no channel for these announcements/);
  assert.match((await head.post(url('moderator'), { title: 'Mods', body: 'hello', ping: 'BASE' })).flash, /posted/); assert.equal(sent(w).length, 0);
  w.h.discord.failures.set(`POST /channels/${CHANNEL}/messages`, { status: 403, code: 50013 });
  assert.match((await lead.post(url('event'), { title: 'Later', body: 'hello' })).flash, /saved here/);
  assert.match((await lead.get(url('event'))).text, /Try Discord again/);
  w.h.discord.failures.clear();
  assert.match((await lead.post(`${url('event')}/2/send`)).flash, /posted/);
  assert.equal((await lead.post(`${url('event')}/2/send`)).status, 404, 'only once');
});

test('Support has its own section: members read, its Department Head posts and pings the /staff list', async () => {
  const w = await start(); await support(w, 'role', SUPPORT_ROLE);
  const sue = await w.as(1, 'Sue', BASE, SUPPORT_ROLE), lead = await w.as(2, 'Sam', BASE, DH, SUPPORT_ROLE), other = await w.as(3, 'Mo', BASE, d('MODERATOR', 'BASE'));
  const home = await sue.get('/');
  assert.match(home.text, /Support Tickets Announcements Chat/); assert.doesNotMatch(home.html, /\/team\/event/);
  assert.match((await lead.get('/')).text, /Head Support/);
  await lead.post(url('support'), { title: 'Tickets', body: 'Answer them', ping: 'TEAM' });
  assert.equal(sent(w)[0].body.content, `<@&${SUPPORT_ROLE}>`);
  assert.match((await sue.get(url('support'))).text, /Answer them/); assert.equal((await sue.post(url('support'), { title: 'x', body: 'y' })).status, 403);
  assert.equal((await other.get(url('support'))).status, 403);
});

test('trials get training and their own team’s trial rooms, and nothing else', async () => {
  const w = await start(), INTERN = R.access.INTERN;
  const trial = await w.as(1, 'Tia', INTERN, d('EVENT_ORGANIZER', 'TRIAL')), sup = await w.as(2, 'Sid', INTERN, TRIAL_SUPPORT), staff = await w.as(3, 'Bo', BASE, d('EVENT_ORGANIZER', 'BASE')), lead = await w.as(4, 'Lena', BASE, DH, d('EVENT_ORGANIZER', 'BASE'));
  const opens = async (who, ...rooms) => { for (const room of ['training', 'event', 'event-trial', 'moderator', 'moderator-trial', 'support', 'support-trial', 'marketplace', 'marketplace-trial']) for (const page of ['announcements', 'chat', 'chat/poll'])
    assert.equal((await who.get(`/team/${room}/${page}`)).status, rooms.includes(room) ? 200 : 403, `${who.name} ${room} ${page}`); };
  await opens(trial, 'training', 'event-trial'); await opens(sup, 'training', 'support-trial'); await opens(staff, 'event', 'event-trial');
  assert.match((await trial.get('/')).text, /Training Announcements Chat/); assert.match((await trial.get('/')).text, /Trial Announcements Trial Chat/);
  assert.match((await lead.get('/team/event/chat')).html, /href="\/team\/event-trial\/chat">Trials/); assert.doesNotMatch((await trial.get('/team/event-trial/chat')).html, /class="tabs"/);
  await lead.post(url('training'), { title: 'Week one', body: 'Read the guide', ping: 'INTERN' });
  assert.equal(sent(w)[0].body.content, `<@&${INTERN}>`);
  for (const t of [trial, sup]) assert.match((await t.get('/notifications')).text, /Training: Week one/);
  assert.doesNotMatch((await staff.get('/notifications')).text, /Week one/);
  await w.as(4, 'Lena', BASE, DH, d('EVENT_ORGANIZER', 'BASE')); w.h.advance(121);
  await lead.post(url('event'), { title: 'Staff only', body: 'secret' });
  assert.match((await staff.get('/notifications')).text, /Staff only/); assert.doesNotMatch((await trial.get('/notifications')).text, /Staff only/);
});

test('chat: write, live updates, deleting, and limits', async () => {
  const w = await start(), at = '/team/event/chat';
  const a = await w.as(1, 'Ann', BASE, d('EVENT_ORGANIZER', 'BASE')), b = await w.as(2, 'Ben', BASE, d('EVENT_ORGANIZER', 'BASE')), head = await w.as(3, 'Hal', BASE, d('EVENT_ORGANIZER', 'HEAD')), viewer = await w.as(4, 'Vic', BASE, DH, d('MODERATOR', 'BASE')), trial = await w.as(5, 'Tia', BASE, d('EVENT_ORGANIZER', 'TRIAL'));
  assert.equal((await a.post(at, { body: 'hi <img src=x>' })).status, 303);
  const res = await b.post(at, { body: 'hello' }, { headers: { 'x-chat': '1' } }); assert.deepEqual(await res.json(), { ok: true });
  const page = await b.get(at); assert.doesNotMatch(page.html, /<img src=x>/); assert.equal((page.html.match(/class="msg staff"/g) ?? []).length, 1);
  const got = await (await a.get(`${at}/poll?after=1`)).json(); assert.deepEqual(got.messages.map(m => [m.name, m.type, m.body]), [['Ben', 'user', 'hello']]);
  assert.match(got.messages[0].avatar, /^https:\/\/cdn\.discordapp\.com\//); assert.match(page.html, /<b><img src="https:\/\/cdn\.discordapp\.com\/[^"]+" width="22"/);
  assert.equal((await viewer.get(at)).status, 200); assert.equal((await viewer.post(at, { body: 'x' })).status, 403); assert.equal((await trial.post(at, { body: 'x' })).status, 403);
  assert.equal((await b.post(`${at}/1/delete`)).status, 404); assert.equal((await viewer.post(`${at}/1/delete`)).status, 404); assert.equal((await head.post('/team/event-trial/chat/1/delete')).status, 404, 'not from another room');
  assert.match((await b.post(`${at}/2/delete`)).flash, /deleted/); assert.match((await head.post(`${at}/1/delete`)).flash, /deleted/);
  assert.equal((await w.h.query('SELECT COUNT(*) n FROM staff_chat_messages'))[0].n, 0);
  assert.equal((await w.h.query("SELECT COUNT(*) n FROM staff_audit_logs WHERE action='chat.delete'"))[0].n, 1);
  for (let i = 0; i < 6; i++) await a.post(at, { body: `m${i}` });
  assert.match((await a.post(at, { body: 'one more' })).flash, /very fast/); w.h.advance(11); assert.match((await a.post(at, { body: 'ok' })).flash, /sent/);
  assert.match((await a.post(at, { body: '  ' })).flash, /required/);
});

test('DM them too: everyone once, the rest a minute later, and never people who left the team', async () => {
  const w = await start(), minute = () => w.h.app.scheduled({ cron: '* * * * *' }, w.h.env, w.h.execution).then(() => w.h.settle()), url_ = url('moderator');
  const head = await w.as(1, 'Hana', BASE, d('MODERATOR', 'HEAD')), mods = [];
  for (let i = 0; i < 12; i++) w.h.advance(120), mods.push(await w.as(10 + i, `Mod${i}`, BASE, d('MODERATOR', 'BASE')));
  const trial = await w.as(40, 'Tim', BASE, d('MODERATOR', 'TRIAL')), dms = () => w.h.discord.dms;
  assert.match((await head.get(url_)).text, /messages the 12 people here/);
  w.h.discord.members.set(mods[0].id, [BASE]); w.h.discord.closedDms.add(mods[1].id);
  const before = w.h.discord.calls.length;
  await head.post(url_, { title: 'Meeting', body: 'Tonight @everyone', dm: '1' });
  assert.ok(w.h.discord.calls.length - before <= 30, 'room left for the database'); assert.equal(dms().length, 5);
  await Promise.all([minute(), minute()]); await minute();
  assert.deepEqual(dms().map(m => m.to).sort(), mods.slice(2).map(m => m.id).sort());
  assert.ok(!dms().some(m => m.to === trial.id || m.to === head.id));
  assert.match(dms()[0].embeds[0].title, /Moderator: Meeting/); assert.deepEqual(dms()[0].allowed_mentions, { parse: [] }); assert.match(dms()[0].components[0].components[0].url, /^https:\/\/staff\..*\/team\/moderator\/announcements#a1$/);
  assert.match((await mods[2].get(url_)).text, /also as a DM/); assert.match((await mods[1].get('/notifications')).text, /Moderator: Meeting/);
  // Discord is down: tried again, not lost
  w.h.advance(121); w.h.discord.failures.set('POST /users/@me/channels', { status: 500, code: 0 });
  await head.post(url_, { title: 'Two', body: 'x', dm: '1' }); const n = dms().length; w.h.discord.failures.clear(); await minute(); await minute();
  assert.equal(dms().length, n + 10);
  w.h.advance(121); await head.post(url_, { title: 'Three', body: 'no box' }); await minute(); assert.equal(dms().length, n + 10);
});
