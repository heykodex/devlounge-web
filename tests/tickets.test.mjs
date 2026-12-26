import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { world, d, BASE, R, visible } from './dash-harness.mjs';
import { USERS, PNG, SITE } from './harness.mjs';
import { CATEGORIES } from '../src/worker/tickets-data.mjs';

const ENV = { STAFF_API_SECRET: 'dash-secret', TICKETS_CHANNEL_ID: '555000000000000009' };
const fd = fields => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };
const HELP = { subject: 'My role is missing', details: 'I verified twice and nothing happened.' };
const idOf = res => res.headers.get('location')?.match(/TK-[A-Z0-9]{8}/)?.[0];
const picture = () => new File([PNG], 'a.png', { type: 'image/png' });

async function member(w, key = 'troll') {
  const { cookie } = await w.h.signIn(key), m = { id: USERS[key][0] };
  m.get = async path => { const res = await w.h.request(path, { cookie }), html = await res.clone().text(); m.csrf = html.match(/name="csrf" value="([a-f0-9]+)"/)?.[1] ?? m.csrf; return Object.assign(res, { html, text: visible(html) }); };
  m.post = async (path, fields = {}, headers = {}) => { const body = fields instanceof FormData ? fields : fd(fields); if (!body.has('csrf')) body.set('csrf', m.csrf); const res = await w.h.request(path, { method: 'POST', cookie, headers, body }); return Object.assign(res, { html: await res.clone().text() }); };
  await m.get('/tickets/new/help');
  return m;
}
const team = (w, type, id, name) => w.h.query('INSERT INTO staff_teams VALUES (?,?,?,?,0)', [type, id, name, 'test']);

test('the ticket page is public, and every kind of ticket has a working form', async () => {
  const w = await world(ENV), home = await w.h.request('/tickets'), html = await home.text();
  assert.equal(home.status, 200);
  for (const [id, c] of Object.entries(CATEGORIES)) {
    assert.ok(html.includes(`/tickets/new/${id}`));
    assert.ok(c.fields.length <= 5 && c.fields.every(f => f.label.length <= 45 && f.hint.length <= 100), 'fits a Discord form');
  }
  const anon = await w.h.request('/tickets/new/scam');
  assert.equal(anon.headers.get('location'), '/signup?return=%2Ftickets%2Fnew%2Fscam');
  assert.ok((await (await w.h.request(anon.headers.get('location'))).text()).includes('return=%2Ftickets%2Fnew%2Fscam'), 'sign-in comes back here');
  const m = await member(w);
  for (const [id, c] of Object.entries(CATEGORIES)) { const p = await m.get(`/tickets/new/${id}`); for (const f of c.fields) assert.ok(p.text.includes(f.label)); }
  for (const bad of ['/tickets/new/nope', '/tickets/new/constructor', '/tickets/x']) assert.equal((await m.get(bad)).status, 404);
});

test('a member opens a ticket, staff reply, and they chat', async () => {
  const w = await world(ENV), mia = await w.as(20, 'Mia', BASE, d('MODERATOR', 'BASE')), m = await member(w);
  const short = await m.post('/tickets/new/help', { subject: 'My role', details: 'short' });
  assert.equal(short.status, 400);
  assert.ok(short.html.includes('needs at least 10') && short.html.includes('My role'), 'keeps what was typed');
  const f = fd({ ...HELP, details: '<img src=x> & I verified twice' }); f.append('images', picture());
  const made = await m.post('/tickets/new/help', f), id = idOf(made);
  assert.match(id, /^TK-/);
  assert.equal(idOf(await m.post('/tickets/new/help', fd({ ...HELP, details: '<img src=x> & I verified twice' }))), id, 'pressing twice opens one ticket');
  const page = await m.get(`/tickets/${id}`);
  assert.ok(page.html.includes('&lt;img src=x&gt;') && page.html.includes('/image/') && page.headers.get('content-security-policy').includes("connect-src 'self'"));
  assert.equal((await m.get(page.html.match(/src="(\/tickets\/[^"]+\/image\/[a-f0-9]{32})"/)[1])).headers.get('content-type'), 'image/png');
  const ping = w.h.discord.posts.find(p => p.channel === ENV.TICKETS_CHANNEL_ID);
  assert.ok(ping && !JSON.stringify(ping).includes('verified'), 'the staff channel only hears that there is a ticket');

  assert.ok((await mia.get('/notifications')).text.includes('New ticket General help from troll.'));
  assert.ok((await mia.get('/tickets')).text.includes(HELP.subject));
  const before = w.h.discord.dms.length;
  w.h.advance(120);
  assert.equal((await mia.post(`/tickets/${id}/message`, fd({ body: 'Try signing out first.' }))).flash, 'Message sent.');
  assert.equal((await mia.post(`/tickets/${id}/message`, fd({ body: 'Did it work?' }), { headers: { 'x-chat': '1' } })).status, 200);
  assert.equal(w.h.discord.dms.length, before + 1, 'one Discord message until they read it');
  const dm = w.h.discord.dms.at(-1);
  assert.equal(dm.to, m.id);
  assert.ok(!JSON.stringify(dm).includes('signing out') && JSON.stringify(dm).includes(`/tickets/${id}`));

  const poll = await (await m.get(`/tickets/${id}/poll?after=0`)).json();
  assert.deepEqual(poll.messages.map(x => [x.name, x.body]), [['DevLounge Staff', 'Try signing out first.'], ['DevLounge Staff', 'Did it work?']]);
  assert.ok(!JSON.stringify(poll).includes('Mia'), 'staff names stay private');
  assert.equal(poll.label, 'Waiting for you');
  // they're reading it live, so Discord stays quiet
  await mia.post(`/tickets/${id}/message`, fd({ body: 'Still there?' }));
  assert.equal(w.h.discord.dms.length, before + 1);
  const pic = fd({ body: '' }); pic.append('images', picture());
  assert.deepEqual(await (await m.post(`/tickets/${id}/reply`, pic, { 'x-chat': '1' })).json(), { ok: true });
  assert.equal((await (await mia.get(`/tickets/${id}/poll?after=3`)).json()).messages[0].pics.length, 1);
  assert.match((await (await m.post(`/tickets/${id}/reply`, { body: ' ' }, { 'x-chat': '1' })).json()).error, /required/);

  await mia.post(`/tickets/${id}/close`);
  assert.match((await (await m.post(`/tickets/${id}/reply`, { body: 'wait' }, { 'x-chat': '1' })).json()).error, /closed/);
  assert.equal((await mia.post(`/tickets/${id}/reopen`)).flash, 'Ticket reopened.');
  assert.equal((await m.post(`/tickets/${id}/close`)).status, 303);
  assert.ok((await m.get(`/tickets/${id}`)).text.includes('troll closed this ticket.'));
});

test('a live chat message the member never saw reaches Discord later', async () => {
  const w = await world(ENV), mia = await w.as(20, 'Mia', BASE, d('MODERATOR', 'BASE')), m = await member(w);
  const id = idOf(await m.post('/tickets/new/help', HELP));
  await mia.post(`/tickets/${id}/message`, fd({ body: 'Hello' }));
  assert.equal(w.h.discord.dms.length, 0);
  await w.h.cron();
  assert.equal(w.h.discord.dms.length, 1);
  await w.h.cron();
  assert.equal(w.h.discord.dms.length, 1);
});

test('other members can’t open a ticket, and forged forms are refused', async () => {
  const w = await world(ENV), m = await member(w), id = idOf(await m.post('/tickets/new/help', HELP)), other = await member(w, 'other');
  for (const p of ['', '/poll']) assert.equal((await other.get(`/tickets/${id}${p}`)).status, 404);
  for (const p of ['reply', 'close']) assert.equal((await other.post(`/tickets/${id}/${p}`, { body: 'hi' })).status, 404);
  assert.ok(!(await other.get('/tickets')).html.includes(id));
  assert.equal((await m.post(`/tickets/${id}/reply`, { body: 'hi', csrf: 'x' })).status, 403);
  assert.equal((await m.post(`/tickets/${id}/reply`, { body: 'hi' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await w.h.request(`/tickets/${id}/poll`)).status, 401);
});

test('each team sees its own tickets, and a taken ticket is private to its owner and seniors', async () => {
  const w = await world(ENV);
  await team(w, 'role', '700000000000000999', 'support');
  const sue = await w.as(20, 'Sue', BASE, '700000000000000999'), mia = await w.as(21, 'Mia', BASE, d('MODERATOR', 'BASE')), sam = await w.as(22, 'Sam', BASE, d('MODERATOR', 'SENIOR'));
  const eve = await w.as(23, 'Eve', BASE, d('EVENT_ORGANIZER', 'HEAD')), ada = await w.as(24, 'Ada', BASE, R.access.ADMINISTRATOR), fay = await w.as(25, 'Fay', BASE, R.access.EQUITY), skye = await w.as(26, 'Skye', BASE, d('SCAM_ASSISTANCE', 'BASE'));
  const m = await member(w), ids = {};
  for (const [cat, c] of Object.entries(CATEGORIES)) { // written straight in: a member can't open this many at once
    const res = cat === 'help' || cat === 'staff' ? idOf(await m.post(`/tickets/new/${cat}`, Object.fromEntries(c.fields.map(f => [f.id, `${cat} ${f.id} answer`])))) : null;
    ids[cat] = res ?? `TK-${cat.toUpperCase().replace(/[^A-HJ-NP-Z]/g, 'X').padEnd(8, 'A')}`;
    if (!res) await w.h.query("INSERT INTO support_tickets (id, category, user_discord_id, user_username, subject, answers_json, answers_hash, created_at, updated_at) VALUES (?,?,?,?,?,'[]','x',1,1)", [ids[cat], cat, m.id, 'troll', `${cat} ticket`]);
  }
  const allowed = [[sue, ['help']], [mia, ['help', 'scam', 'report', 'market']], [skye, ['scam']], [ada, Object.keys(ids)], [fay, Object.keys(ids)]];
  for (const [who, cats] of allowed) {
    const list = await who.get('/tickets');
    for (const [cat, id] of Object.entries(ids)) {
      assert.equal(list.html.includes(id), cats.includes(cat), `${who.name} list ${cat}`);
      assert.equal((await who.get(`/tickets/${id}`)).status, cats.includes(cat) ? 200 : 403, `${who.name} open ${cat}`);
    }
  }
  assert.equal((await eve.get('/tickets')).status, 403);
  assert.ok(!(await eve.get('/')).html.includes('href="/tickets"'));
  assert.ok(!(await mia.get('/notifications')).text.includes('Report a staff member'), 'a report about staff only reaches administrators');

  await sue.post(`/tickets/${ids.help}/message`, fd({ body: 'Hi' }));
  assert.equal((await mia.get(`/tickets/${ids.help}`)).status, 403);
  assert.ok(!(await mia.get('/tickets?q=help')).html.includes(ids.help));
  for (const [action, fields] of [['message', { body: 'x' }], ['claim', {}], ['release', {}], ['close', {}], ['assign', { to: mia.id }]]) assert.equal((await mia.post(`/tickets/${ids.help}/${action}`, fd(fields))).status, 403, action);
  assert.equal((await sue.post(`/tickets/${ids.help}/assign`, { to: mia.id })).status, 403, 'only seniors hand tickets over');
  assert.equal((await sam.get(`/tickets/${ids.help}`)).status, 200);
  assert.match((await sam.post(`/tickets/${ids.help}/assign`, { to: eve.id })).flash, /can’t handle/);
  assert.equal((await sam.post(`/tickets/${ids.help}/assign`, { to: mia.id })).flash, 'Given to Mia.');
  assert.equal((await sue.get(`/tickets/${ids.help}`)).status, 403);
  await mia.post(`/tickets/${ids.help}/release`);
  assert.equal((await sue.post(`/tickets/${ids.help}/claim`)).status, 303);
  assert.ok((await sue.get(`/tickets/${ids.help}`)).text.includes('taken by Sue'));
});

test('The DevLounge bot opens tickets with a signed request, within the same limits', async () => {
  const w = await world(ENV);
  const send = async (body, secret = ENV.STAFF_API_SECRET) => {
    const raw = JSON.stringify(body), ts = String(w.h.now());
    const res = await w.h.request('/internal/tickets', { method: 'POST', body: raw, headers: { 'x-staff-timestamp': ts, 'x-staff-signature': createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex') } });
    return { status: res.status, ...await res.json() };
  };
  const body = n => ({ action: 'create', userId: USERS.troll[0], username: 'troll', category: 'help', answers: { ...HELP, subject: `Question ${n}` } });
  assert.equal((await send(body(0), 'wrong')).status, 401);
  const first = await send(body(1));
  assert.ok(first.ok && first.url === `${SITE}/tickets/${first.id}`);
  assert.equal((await send(body(1))).id, first.id);
  assert.match((await send({ ...body(2), category: 'nope' })).error, /Pick/);
  await send(body(2)); await send(body(3));
  assert.match((await send(body(4))).error, /last hour/);
  const m = await member(w);
  assert.ok((await m.get(`/tickets/${first.id}`)).text.includes('Question 1'));
  await assert.rejects(w.h.query("UPDATE support_tickets SET subject='x'"), /cannot be changed/);
});
