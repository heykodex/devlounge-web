import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, d, BASE, R, config } from './dash-harness.mjs';

const DH = R.access.DEPARTMENT_HEAD, CHANNEL = '710000000000000001', SUPPORT_ROLE = '710000000000000009';
const staffConfig = { ...config, channels: { event: CHANNEL, support: CHANNEL, moderator: 'CONFIGURE_CHANNEL_ID' } };
const start = () => world({}, { staffConfig });
const sent = w => w.h.discord.calls.filter(c => c.method === 'POST' && c.path === `/channels/${CHANNEL}/messages`);
const support = (w, type, id) => w.h.query("INSERT INTO staff_teams VALUES (?,?,'support','test',0)", [type, id]);
const url = team => `/team/${team}/announcements`;

test('a Department Head announces to their own team, with only the pings they chose', async () => {
  const w = await start();
  const lead = await w.as(1, 'Lena', BASE, DH, d('EVENT_ORGANIZER', 'BASE')), trial = await w.as(2, 'Tim', BASE, d('EVENT_ORGANIZER', 'TRIAL')), mod = await w.as(3, 'Mo', BASE, d('MODERATOR', 'BASE'));
  assert.match((await lead.get(url('event'))).html, /name="ping" value="TRIAL"/);
  const res = await lead.post(url('event'), { title: 'Polls <b>', body: 'Make one every day @everyone', ping: 'TRIAL' });
  assert.match(res.flash, /posted/);
  const [msg] = sent(w);
  assert.equal(msg.body.content, `<@&${d('EVENT_ORGANIZER', 'TRIAL')}>`);
  assert.deepEqual(msg.body.allowed_mentions, { parse: [], roles: [d('EVENT_ORGANIZER', 'TRIAL')], users: [] });
  const seen = await trial.get(url('event'));
  assert.match(seen.text, /Make one every day/); assert.match(seen.text, /for Trials/); assert.doesNotMatch(seen.html, /Polls <b>/); assert.doesNotMatch(seen.html, /name="title"/);
  assert.match((await trial.get('/notifications')).text, /Event Team: Polls/);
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
  assert.match((await head.get(url('moderator'))).text, /isn't set up for this team/);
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
  assert.match(home.text, /Support Tickets Announcements/); assert.doesNotMatch(home.html, /\/team\/event/);
  assert.match((await lead.get('/')).text, /Head Support/);
  await lead.post(url('support'), { title: 'Tickets', body: 'Answer them', ping: 'TEAM' });
  assert.equal(sent(w)[0].body.content, `<@&${SUPPORT_ROLE}>`);
  assert.match((await sue.get(url('support'))).text, /Answer them/); assert.equal((await sue.post(url('support'), { title: 'x', body: 'y' })).status, 403);
  assert.equal((await other.get(url('support'))).status, 403);
});
