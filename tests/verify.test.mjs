import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS } from './harness.mjs';
import { drawPrize, PRIZES } from '../src/worker/verify.mjs';

const ADMIN_ROLE = '700000000000000001';
const config = { access: { ADMINISTRATOR: ADMIN_ROLE }, departments: {}, names: {} };
const form = (path, cookie, body) => ({ method: 'POST', cookie, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
const csrfOf = html => html.match(/name="csrf" value="([a-f0-9]+)"/)[1];

test('the prize table adds up to 100 and the draw follows it', () => {
  assert.equal(PRIZES.reduce((n, p) => n + p.weight, 0), 100);
  const edges = [[0, 'brik-500'], [49, 'brik-500'], [50, 'vigimod-5d'], [79, 'vigimod-5d'], [80, 'brik-1500'], [94, 'brik-1500'], [95, 'robux-50'], [98, 'robux-50'], [99, 'robux-200']];
  for (const [roll, key] of edges) assert.equal(drawPrize(() => roll).key, key, `roll ${roll}`);
});

test('the verify host sends people to Discord sign-in, with no account code of its own', async () => {
  const h = await setup();
  const res = await h.request('https://verify.devlounge.cc/');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Log in with Discord/);
  assert.match(html, /auth\/discord\?return=%2Fconnections/);
});

test('signing in for verification lands on connections, where Roblox is only "Coming soon"', async () => {
  const h = await setup();
  const { res, cookie } = await h.signIn('other', { ip: '203.0.113.5' });
  assert.equal(res.status, 303);
  const page = await (await h.request('/connections', { cookie })).text();
  assert.match(page, /Coming soon/);
  assert.match(page, /<button[^>]*disabled/);
  assert.equal((await h.request('/connections')).status, 303); // signed out → login
});

test('the first account on an address keeps it; another account there becomes its alt and loses its address', async () => {
  const h = await setup();
  await h.signIn('other', { ip: '198.51.100.7' });
  await h.signIn('troll', { ip: '198.51.100.7' });
  const ips = await h.query('SELECT discord_id, ip FROM member_ips');
  assert.deepEqual(ips.map(r => [r.discord_id, r.ip]), [[USERS.other[0], '198.51.100.7']]);
  const alts = await h.query('SELECT alt_discord_id, main_discord_id FROM alt_links');
  assert.deepEqual(alts.map(r => [r.alt_discord_id, r.main_discord_id]), [[USERS.troll[0], USERS.other[0]]]);
  await h.signIn('troll', { ip: '192.0.2.99' }); // an alt stays an alt and its new address is not kept either
  assert.equal((await h.query('SELECT * FROM member_ips')).length, 1);
  assert.deepEqual((await h.query('SELECT DISTINCT discord_id FROM seen_networks UNION SELECT discord_id FROM seen_browsers')).map(r => r.discord_id), [USERS.other[0]]);
  assert.equal((await h.query("SELECT * FROM admin_logs WHERE kind='alt-detected'")).length, 1);
});

test('a different address for the same account is simply updated', async () => {
  const h = await setup();
  await h.signIn('other', { ip: '198.51.100.7' });
  await h.signIn('other', { ip: '198.51.100.8' });
  assert.deepEqual((await h.query('SELECT ip FROM member_ips')).map(r => r.ip), ['198.51.100.8']);
});

test('only the first 100 real accounts get a spin, and alts get none', async () => {
  const h = await setup();
  await h.signIn('other', { ip: '10.0.0.1' });
  await h.signIn('troll', { ip: '10.0.0.1' }); // alt
  assert.deepEqual((await h.query('SELECT discord_id FROM spin_slots')).map(r => r.discord_id), [USERS.other[0]]);
  for (let i = 2; i <= 100; i++) await h.client.execute({ sql: 'INSERT OR IGNORE INTO spin_slots (discord_id, slot, granted_at) VALUES (?,?,0)', args: [`x${i}`, i] });
  await h.signIn('mod', { ip: '10.0.0.2' });
  assert.equal((await h.query('SELECT * FROM spin_slots')).length, 100);
  assert.equal((await h.query('SELECT * FROM spin_slots WHERE discord_id=?', [USERS.mod[0]])).length, 0);
  await assert.rejects(h.client.execute({ sql: 'INSERT INTO spin_slots (discord_id, slot, granted_at) VALUES (?,?,0)', args: ['y', 101] }));
});

test('spinning pays out once, saves the prize in the inventory and rejects forged or repeated spins', async () => {
  const h = await setup();
  const { cookie } = await h.signIn('other', { ip: '10.0.0.1' });
  const spin = await (await h.request('/spin', { cookie })).text();
  assert.match(spin, /50%/); assert.match(spin, /200 Robux/);
  const csrf = csrfOf(spin);
  assert.equal((await h.request('/spin', form('/spin', cookie, { csrf: 'nope' }))).status, 403);
  const [a, b] = await Promise.all([h.request('/spin', form('/spin', cookie, { csrf })), h.request('/spin', form('/spin', cookie, { csrf }))]);
  assert.equal((await h.query('SELECT * FROM inventory')).length, 1);
  assert.equal([a, b].filter(r => /won=/.test(r.headers.get('location'))).length, 1);
  const inv = await (await h.request('/inventory', { cookie })).text();
  const href = inv.match(/href="(\/inventory\/[a-f0-9]{32})"/)[1];
  const item = await (await h.request(href, { cookie })).text();
  assert.match(item, /Contact Kodex on Discord/);
  assert.match(await (await h.request('/spin', { cookie })).text(), /No spin available/);
  // another member can't open it
  const other = await h.signIn('troll', { ip: '10.0.0.9' });
  assert.equal((await h.request(href, { cookie: other.cookie })).status, 404);
  // inventory can't be deleted
  await assert.rejects(h.client.execute('DELETE FROM inventory'));
});

test('a login that began on the verify page spins first when a spin is waiting', async () => {
  const h = await setup();
  const start = await h.request('/auth/discord?return=/connections');
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  h.discord.oauthUser = { id: USERS.other[0], username: USERS.other[1], avatar: null };
  const done = await h.request(`/auth/callback?code=abc&state=${state}`, { cookie: start.headers.getSetCookie().map(c => c.split(';')[0]).join('; '), headers: { 'cf-connecting-ip': '10.1.1.1' } });
  assert.equal(done.headers.get('location'), '/spin');
});

test('admin logs are plain HTML and for administrators only', async () => {
  const h = await setup({ staffConfig: config });
  h.discord.members.set(USERS.boss[0], [ADMIN_ROLE]);
  const main = await h.signIn('other', { ip: '198.51.100.7' });
  await h.signIn('troll', { ip: '198.51.100.7' });
  const boss = await h.signIn('boss', { ip: '198.51.100.20' });
  assert.equal((await h.request('/adminlogs')).status, 303);
  assert.equal((await h.request('/adminlogs', { cookie: main.cookie })).status, 403);
  const res = await h.request('/adminlogs', { cookie: boss.cookie });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /198\.51\.100\.7/);
  assert.match(html, new RegExp(USERS.troll[0]));
  assert.ok(!/<style|<script/.test(html));
  assert.equal((html.match(/198\.51\.100\.7/g) ?? []).length, 1); // the alt's address was never kept, so it appears once
});

test('Shop is an honest Coming soon page, and the nav points at the live Marketplace', async () => {
  const h = await setup();
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../src/pages/shop.html', import.meta.url), 'utf8');
  assert.match(html, /Coming soon/); assert.match(html, /under work/); assert.match(html, /aren’t promising/);
  const config = JSON.parse(readFileSync(new URL('../site.config.json', import.meta.url), 'utf8'));
  assert.equal(config.shopUrl, '/shop.html');
  assert.equal(config.marketplaceUrl, '/marketplace');
  assert.ok(h);
});

test('real accounts get the Community Verified role; alts and role failures don’t block sign-in', async () => {
  const h = await setup({ env: { VERIFIED_ROLE_ID: '600000000000000005' } });
  await h.signIn('other', { ip: '10.9.9.1' });
  await h.signIn('troll', { ip: '10.9.9.1' }); // alt
  const puts = h.discord.did('PUT', /\/roles\//);
  assert.equal(puts.length, 1);
  assert.match(puts[0].path, new RegExp(`${USERS.other[0]}/roles/600000000000000005`));
  h.discord.failures.set('PUT /guilds', { status: 403, code: 50013 });
  assert.equal((await h.signIn('mod', { ip: '10.9.9.2' })).res.status, 303);
});

test('a refused spin says why', async () => {
  const h = await setup();
  const { cookie } = await h.signIn('other', { ip: '10.0.0.1' });
  const csrf = (await (await h.request('/spin', { cookie })).text()).match(/name="csrf" value="([a-f0-9]+)"/)[1];
  assert.match(await (await h.request('/spin', { method: 'POST', body: new URLSearchParams({ csrf }) })).text(), /Sign in again/);
  assert.match(await (await h.request('/spin', { method: 'POST', cookie, headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf }) })).text(), /another site/);
  assert.match(await (await h.request('/spin', { method: 'POST', cookie, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf: 'nope' }) })).text(), /out of date/);
});

test('a spin after a redirect from Discord (Origin: null) works, but a real cross-site post does not', async () => {
  const h = await setup();
  const { cookie } = await h.signIn('other', { ip: '10.0.0.1' });
  const csrf = (await (await h.request('/spin', { cookie })).text()).match(/name="csrf" value="([a-f0-9]+)"/)[1];
  const post = headers => h.request('/spin', { method: 'POST', cookie, headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams({ csrf }) });
  assert.equal((await post({ origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post({ origin: 'null' })).status, 403); // null with no same-origin proof is refused
  assert.equal((await post({ origin: 'null', 'sec-fetch-site': 'cross-site' })).status, 403);
  const ok = await post({ origin: 'null', 'sec-fetch-site': 'same-origin' });
  assert.equal(ok.status, 303);
  assert.match(ok.headers.get('location'), /\/spin\?won=/);
});

test('an account that is flagged as an alt after it got a spin can no longer use it', async () => {
  const h = await setup();
  const { cookie } = await h.signIn('troll', { ip: '10.4.4.1' }); // gets a spin slot
  const csrf = (await (await h.request('/spin', { cookie })).text()).match(/name="csrf" value="([a-f0-9]+)"/)[1];
  await h.client.execute({ sql: 'INSERT INTO alt_links VALUES (?,?,?)', args: [USERS.troll[0], USERS.other[0], 1] });
  const spin = await (await h.request('/spin', { cookie })).text();
  assert.match(spin, /No spin available/);
  const res = await h.request('/spin', { method: 'POST', cookie, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf }) });
  assert.match(res.headers.get('location'), /^\/spin$/); // refused: no prize, back to the spin page
  assert.equal((await h.query('SELECT * FROM inventory')).length, 0);
});
