import { test } from 'node:test';
import { splitMentions } from '../src/worker/staff-chat.mjs';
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

test('/staff also puts people in Marketplace, but never opens the staff portal by itself', async () => {
  const w = await start(), put = (type, id) => w.h.query("INSERT INTO staff_teams VALUES (?,?,'marketplace','test',0)", [type, id]);
  const mia = await w.as(1, 'Mia', BASE), lead = await w.as(2, 'Max', BASE, DH, SUPPORT_ROLE), out = await w.as(3, 'Out', SUPPORT_ROLE);
  assert.equal((await mia.get(url('marketplace'))).status, 403);
  await put('role', SUPPORT_ROLE); await put('user', mia.id);
  assert.match((await mia.get('/')).text, /Marketplace Staff/); assert.equal((await mia.get(url('marketplace'))).status, 200);
  assert.doesNotMatch((await mia.get('/')).text, /Head Marketplace/); assert.match((await lead.get('/')).text, /Head Marketplace Staff/);
  assert.equal((await mia.get(url('support'))).status, 403); assert.match((await out.get(url('marketplace'))).text, /Login with Discord/);
  assert.match((await lead.get(url('marketplace'))).html, /name="title"/);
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
  const js = { headers: { 'x-chat': '1' } };
  const res = await b.post(at, { body: 'hello' }, js); assert.deepEqual(await res.json(), { ok: true });
  const page = await b.get(at); assert.doesNotMatch(page.html, /<img src=x>/); assert.equal((page.html.match(/class="pfp" src="https:\/\/cdn\.discordapp\.com\//g) ?? []).length, 2);
  const v = page.html.match(/data-version="(\d+)"/)[1]; assert.equal(v, '2');
  assert.deepEqual(await (await b.get(`${at}/poll?v=2`)).json(), { same: true });
  const got = await (await b.get(`${at}/poll?v=1`)).json(); assert.equal(got.version, 2); assert.match(got.html, /hello/);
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
  assert.ok(w.h.discord.calls.length - before <= 30, 'room left for the database'); assert.equal(dms().length, 3);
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

const api = (w, who, action, endpoint = `https://fcm.googleapis.com/fcm/send/${who.name}`, headers = {}) => w.h.request('https://staff.devlounge.cc/api/push', { method: 'POST', cookie: who.cookie, headers: { 'content-type': 'application/json', origin: 'https://staff.devlounge.cc', ...headers }, body: JSON.stringify({ action, endpoint }) });
const everyMinute = w => w.h.app.scheduled({ cron: '* * * * *' }, w.h.env, w.h.execution).then(() => w.h.settle());
const EV = r => [BASE, d('EVENT_ORGANIZER', r)];

test('names are found in a message whatever else it says', () => {
  const people = [['1', 'Ann'], ['2', 'Anna B.'], ['3', 'V E Y R A (NEW ACCOUNT)'], ['4', 'ann']], ids = body => splitMentions(body, people).flatMap(s => s.ids ?? []);
  assert.deepEqual(ids('hi @anna b. and @V E Y R A (NEW ACCOUNT)!'), ['2', '3']); assert.deepEqual(ids('@Ann, hi'), ['1', '4']);
  assert.deepEqual(ids('@Annabel me@x.com @'), []); assert.equal(splitMentions('a @Ann b', people).map(s => s.text).join(''), 'a @Ann b');
});

test('pings, replies and reactions in a chat', async () => {
  const w = await start(), at = '/team/event/chat', js = { headers: { 'x-chat': '1' } };
  const a = await w.as(1, 'Ann', ...EV('BASE')), b = await w.as(2, 'Ben', ...EV('BASE')), gone = await w.as(3, 'Gus', ...EV('BASE')), other = await w.as(4, 'Olga', BASE, d('MODERATOR', 'BASE')), trial = await w.as(5, 'Tia', ...EV('TRIAL'));
  w.h.discord.members.set(gone.id, [BASE, d('MODERATOR', 'BASE')]);
  await a.post(at, { body: 'ready? @Ben @Gus @Olga @Ann @Tia <b>' });
  const note = async id => (await w.h.query('SELECT * FROM staff_notifications WHERE user_id=? AND kind LIKE ?', [id, 'chat%']));
  assert.match((await note(b.id))[0].title, /^Ann pinged you in Event Team chat$/); for (const x of [a, gone, other, trial]) assert.equal((await note(x.id)).length, 0, x.name);
  const page = await b.get(at); assert.match(page.html, /class="m pinged" id="m1"/); assert.match(page.html, /<span class="mention me">@Ben<\/span>/); assert.match(page.html, /&lt;b&gt;/);
  assert.ok((await note(b.id))[0].read_at, 'reading the chat clears it'); w.h.advance(60); await everyMinute(w); assert.equal(w.h.discord.dms.length, 0);
  // Replies
  await b.post(at, { body: 'yes', reply_to: '1' }, js); assert.match((await note(a.id))[0].title, /Ben replied to you/);
  assert.match((await a.get(at)).html, /<a class="re" href="#m1"><img[^>]+><b>@Ann<\/b> <span>ready\?/);
  assert.equal((await b.post('/team/moderator/chat', { body: 'x', reply_to: '1' }, js)).status, 403); assert.equal((await b.post(at, { body: 'x', reply_to: '99' }, js)).status, 400);
  // Reactions
  const react = (who, fields, id = 1) => who.post(`${at}/${id}/react`, fields, js);
  await react(b, { emoji: '🎉', on: '1' }); await react(b, { emoji: '🎉', on: '1' }); await react(a, { emoji: '🎉', on: '1' });
  assert.match((await a.get(at)).html, /data-react="🎉" aria-pressed="true" title="Ben, Ann"[^>]*>🎉<span>2</); assert.equal((await note(a.id)).length, 1, 'a reaction pings nobody');
  await react(a, { emoji: '🎉', on: '0' }); assert.match((await a.get(at)).html, /aria-pressed="false" title="Ben"/);
  assert.equal((await react(a, { emoji: '<b>', on: '1' })).status, 400); assert.equal((await react(a, { emoji: '👍', on: '1' }, 50)).status, 400); assert.equal((await react(trial, { emoji: '👍', on: '1' })).status, 403);
  // Deleting takes everything with it
  await a.post(`${at}/1/delete`, {}, js); assert.equal((await w.h.query('SELECT COUNT(*) n FROM staff_chat_reactions'))[0].n, 0); assert.equal((await note(b.id)).length, 0); assert.match((await a.get(at)).text, /original message was deleted/);
  w.h.advance(20); for (let i = 10; i < 16; i++) await w.as(i, `P${i}`, ...EV('BASE'));
  assert.match((await a.post(at, { body: '@P10 @P11 @P12 @P13 @P14 @P15' })).flash, /up to 5 people/);
});

test('a ping someone doesn’t see becomes a DM, not too often, and never when muted', async () => {
  const w = await start(), at = '/team/event/chat', dms = () => w.h.discord.dms.filter(m => m.embeds), ping = async () => { w.h.advance(15); await a.post(at, { body: 'hey @Ben' }); await everyMinute(w); w.h.advance(30); await everyMinute(w); await everyMinute(w); };
  const a = await w.as(1, 'Ann', ...EV('BASE')), b = await w.as(2, 'Ben', ...EV('BASE'));
  await ping(); assert.equal(dms().length, 1); assert.equal(dms()[0].to, b.id); assert.match(dms()[0].components[0].components[0].url, /\/team\/event\/chat#m1$/);
  await ping(); assert.equal(dms().length, 1); w.h.advance(600); await ping(); assert.equal(dms().length, 2);
  assert.match((await b.post('/notifications/settings', { push: 'off', dm_chat: '1' })).flash, /Saved/); w.h.advance(600); await ping(); assert.equal(dms().length, 2, 'muted');
  await b.post('/notifications/settings', { push: 'important' }); w.h.advance(600); await ping(); assert.equal(dms().length, 2, 'DMs off');
  await b.post('/notifications/settings', { push: 'important', dm_chat: '1' }); await api(w, b, 'on'); w.h.advance(600); await ping(); assert.equal(dms().length, 2, 'push instead'); assert.equal(w.h.discord.pushes.length, 1);
});

test('push: signed, empty, for the right people, and only what they want', async () => {
  const w = await start(), a = await w.as(1, 'Ann', ...EV('HEAD')), b = await w.as(2, 'Ben', ...EV('BASE')), pushes = () => w.h.discord.pushes, news = '/team/event/announcements';
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.test/x', 'https://fcm.googleapis.com.evil.test/', 'https://localhost/', 'https://a@fcm.googleapis.com/', '', null]) assert.equal((await api(w, b, 'on', bad)).status, 400, String(bad));
  assert.equal((await api(w, b, 'on', undefined, { origin: 'https://evil.test' })).status, 403);
  await a.post('/team/event/chat', { body: 'old @Ben' }); assert.deepEqual(await (await api(w, b, 'on')).json(), { on: true }); await everyMinute(w); assert.equal(pushes().length, 0, 'nothing from before');
  await a.post(news, { title: 'Meeting', body: 'Tonight' }); assert.equal(pushes().length, 1); await everyMinute(w); assert.equal(pushes().length, 1);
  const { headers, body, url: sentTo } = pushes()[0]; assert.equal(body, undefined); assert.equal(sentTo, 'https://fcm.googleapis.com/fcm/send/Ben');
  const [, jwt, key] = headers.authorization.match(/^vapid t=([^,]+), k=(.+)$/), [h, claims, sig] = jwt.split('.'), raw = s => Buffer.from(s, 'base64url');
  const pub = await crypto.subtle.importKey('raw', raw(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, raw(sig), Buffer.from(`${h}.${claims}`))); assert.equal(JSON.parse(raw(claims)).aud, 'https://fcm.googleapis.com');
  assert.match((await b.get('/notifications/settings')).html, new RegExp(`data-push="${key}"`)); assert.doesNotMatch((await b.get('/notifications/settings')).html, /"d":/);
  const next = await (await api(w, b, 'next')).json(); assert.deepEqual(next.notifications.map(n => [n.title, n.link]), [['Event Team: Meeting', `${news}#a1`]]); assert.deepEqual(await (await api(w, b, 'next')).json(), { notifications: [] });
  assert.deepEqual(await (await api(w, a, 'next', 'https://fcm.googleapis.com/fcm/send/Ben')).json(), { notifications: [] }, 'someone else’s device');
  // Tasks only with "Everything"
  const other = () => w.h.query("INSERT INTO staff_notifications (user_id, kind, title, body, link, dedupe_key, created_at) VALUES (?,'task-assigned','Task','x','/tasks/1',?,?)", [b.id, String(Math.random()), Number(w.h.now?.() ?? 0) || Math.floor(Date.now() / 1000) + 5]);
  await other(); await everyMinute(w); assert.equal(pushes().length, 1); await b.post('/notifications/settings', { push: 'all' }); await everyMinute(w); assert.equal(pushes().length, 2);
  await b.post('/notifications/settings', { push: 'off' }); w.h.advance(121); await a.post(news, { title: 'Two', body: 'x' }); assert.equal(pushes().length, 2, 'muted');
  // Trouble: tried again; gone: forgotten
  await b.post('/notifications/settings', { push: 'important' }); w.h.discord.pushStatus = 503; await everyMinute(w); w.h.discord.pushStatus = 410; await everyMinute(w); assert.equal((await w.h.query('SELECT COUNT(*) n FROM staff_push_devices'))[0].n, 1, 'a new device gets another try'); w.h.advance(301); await everyMinute(w); assert.equal(pushes().length, 5); assert.equal((await w.h.query('SELECT COUNT(*) n FROM staff_push_devices'))[0].n, 0);
  await api(w, b, 'on'); await api(w, b, 'off'); assert.equal((await w.h.query('SELECT COUNT(*) n FROM staff_push_devices'))[0].n, 0);
  for (const f of ['/room.js', '/push.js', '/staff-sw.js', '/staff.webmanifest']) assert.equal((await w.h.request(`https://staff.devlounge.cc${f}`)).status, 200, f);
});

test('GIF links turn into the GIF, and only from the GIF sites', async () => {
  const w = await start(), at = '/team/event/chat', a = await w.as(1, 'Ann', ...EV('BASE')), b = await w.as(2, 'Ben', ...EV('BASE'));
  const say = async body => { w.h.advance(5); await a.post(at, { body }); return (await w.h.query('SELECT body, gif FROM staff_chat_messages ORDER BY id DESC LIMIT 1'))[0]; };
  assert.deepEqual({ ...await say('https://tenor.com/view/cat-cute-gif-123') }, { body: '', gif: 'https://media1.tenor.com/m/abc/cat.gif' });
  assert.deepEqual({ ...await say('look @Ben https://giphy.com/gifs/cat-work-JIX9t2j0ZTN9S') }, { body: 'look @Ben', gif: 'https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif' });
  assert.equal((await say('https://media.tenor.com/x/y.gif?a=1')).gif, 'https://media.tenor.com/x/y.gif');
  for (const link of ['https://tenor.com/view/bad-1', 'https://evil.test/tenor.com/x.gif', 'https://tenor.com.evil.test/view/a-1', 'https://giphy.com/login', 'http://tenor.com/view/a-1']) assert.deepEqual({ ...await say(link) }, { body: link, gif: null });
  const res = await b.get(at); assert.match(res.html, /<img class="gif" src="https:\/\/media1\.tenor\.com\/m\/abc\/cat\.gif" alt="GIF from Ann">/); assert.match(res.headers.get('content-security-policy'), /img-src[^;]*giphy/); assert.doesNotMatch((await b.get('/')).headers.get('content-security-policy'), /giphy/);
});

test('looks like Discord: blocks, colors, links, emojis and the server’s own', async () => {
  const w = await start(), at = '/team/event/chat', js = { headers: { 'x-chat': '1' } }, a = await w.as(1, 'Ann', ...EV('BASE')), b = await w.as(2, 'Ben', ...EV('BASE'));
  w.h.discord.roles.push({ id: d('EVENT_ORGANIZER', 'BASE'), color: 0x0a9bff, position: 2 }, { id: BASE, color: 0xff0000, position: 1 }); w.h.advance(400);
  for (const body of ['one :lounge: https://devlounge.cc/x?a=1&b="2". ok', 'two', '😂🔥', ':party_cat:', '12']) await a.post(at, { body });
  const { html } = await b.get(at), li = n => html.slice(html.indexOf(`id="m${n}"`), html.indexOf('</li>', html.indexOf(`id="m${n}"`)));
  assert.match(li(1), /<b data-color="#0a9bff">Ann<\/b>/); assert.match(li(1), /<img class="emoji" src="https:\/\/cdn\.discordapp\.com\/emojis\/900000000000000001\.png\?size=64" alt=":lounge:"/);
  assert.doesNotMatch(li(1), /"2"/);
  assert.match(html, /class="m more" id="m2"/); assert.match(li(3), /class="body big"/); assert.match(li(4), /big"><img class="emoji"[^>]+\.gif/); assert.doesNotMatch(li(5), /big/);
  const react = (emoji, on = '1') => b.post(`${at}/1/react`, { emoji, on }, js);
  assert.equal((await react('<:lounge:900000000000000001>')).status, 200); assert.equal((await react('<:other:900000000000000009>')).status, 400); assert.equal((await react('🦄')).status, 200);
  assert.match((await b.get(at)).html, /data-react="&lt;:lounge:900000000000000001&gt;" aria-pressed="true"/);
  assert.equal((await (await b.get('/api/emoji')).json()).emojis.length, 2);
  w.h.advance(12); await b.post(at, { body: '@Ann :lounge:' }); assert.equal((await w.h.query("SELECT body FROM staff_notifications WHERE kind LIKE 'chat%'"))[0].body, '@Ann :lounge:');
});

test('the GIF picker: off without a key, and the key stays on the server', async () => {
  const off = await start(); assert.deepEqual(await (await (await off.as(1, 'Ann', ...EV('BASE'))).get('/api/gifs?q=cat')).json(), { off: true });
  const w = await world({ KLIPY_API_KEY: 'secret-key' }, { staffConfig }), a = await w.as(1, 'Ann', ...EV('BASE')), asked = [];
  const f = n => ({ url: `https://static.klipy.com/ii/${n}.gif`, dims: [200, 100] });
  w.h.discord.klipy = u => { asked.push(u); return u.pathname === '/v2/categories' ? { tags: [{ searchterm: 'awkward', image: 'https://static1.klipy.com/a.gif' }, { searchterm: 'ew', image: 'https://evil.test/a.gif' }] } : { results: [{ content_description: 'Cat', media_formats: { gif: f('big'), tinygif: f('small') } }, { media_formats: { gif: { url: 'https://evil.test/x.gif' } } }] }; };
  assert.deepEqual(await (await a.get('/api/gifs')).json(), { topics: [{ name: 'awkward', image: 'https://static1.klipy.com/a.gif' }, { name: 'ew', image: null }] });
  const found = await a.get('/api/gifs?q=Cat'); assert.deepEqual(await found.json(), { gifs: [{ url: 'https://static.klipy.com/ii/big.gif', small: 'https://static.klipy.com/ii/small.gif', w: 200, h: 100, alt: 'Cat' }] }); assert.doesNotMatch(found.html, /secret-key/);
  await a.get('/api/gifs?q=cat'); assert.equal(asked.length, 2, 'asked once'); assert.equal(asked[1].searchParams.get('contentfilter'), 'high');
  await a.post('/team/event/chat', { body: 'https://static.klipy.com/ii/big.gif' }); assert.match((await a.get('/team/event/chat')).html, /class="gif" src="https:\/\/static\.klipy\.com\/ii\/big\.gif"/);
  w.h.discord.klipy = () => { throw new Error('down'); }; assert.equal((await a.get('/api/gifs?q=dog')).status, 502);
});
