import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS } from './harness.mjs';

const ADMIN_ROLE = '700000000000000001';
const config = { access: { ADMINISTRATOR: ADMIN_ROLE }, departments: {}, names: {} };
const form = (path, cookie, body) => ({ method: 'POST', cookie, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });

test('the verify host sends people to Discord sign-in, with no account code of its own', async () => {
  const h = await setup();
  const res = await h.request('https://verify.devlounge.cc/');
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Start verification/);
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
  assert.equal((await h.query("SELECT * FROM admin_logs WHERE kind='alt-detected'")).length, 1);
});

test('a different address for the same account is simply updated', async () => {
  const h = await setup();
  await h.signIn('other', { ip: '198.51.100.7' });
  await h.signIn('other', { ip: '198.51.100.8' });
  assert.deepEqual((await h.query('SELECT ip FROM member_ips')).map(r => r.ip), ['198.51.100.8']);
});

test('only the first 100 real accounts become Early Members, and alts get none', async () => {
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

test('an Early Member gets the badge in their inventory, once, and the badge can’t be deleted', async () => {
  const h = await setup();
  const { cookie } = await h.signIn('other', { ip: '10.0.0.1' });
  await h.signIn('other', { ip: '10.0.0.1' }); // signing in again adds nothing
  assert.deepEqual((await h.query('SELECT prize FROM inventory')).map(r => r.prize), ['early-member']);
  const inv = await (await h.request('/inventory', { cookie })).text();
  assert.match(inv, /Early Member badge/);
  const item = await (await h.request(inv.match(/href="(\/inventory\/[a-f0-9]{32})"/)[1], { cookie })).text();
  assert.match(item, /Member 1 of 100/); assert.match(item, /In the future, you can use this badge for exclusive items/); assert.doesNotMatch(item, /Contact Kodex/);
  await assert.rejects(h.client.execute('DELETE FROM inventory'));
  assert.equal((await h.request('/spin', { cookie })).status, 404); // the spin is gone
  assert.ok([404, 405].includes((await h.request('/spin', { method: 'POST', cookie })).status));
});

test('verifying from the verify page lands on the welcome once, and later sign-ins go straight to Connections', async () => {
  const h = await setup();
  const login = async () => {
    const start = await h.request('/auth/discord?return=/connections');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    h.discord.oauthUser = { id: USERS.other[0], username: USERS.other[1], avatar: null };
    return h.request(`/auth/callback?code=abc&state=${state}`, { cookie: start.headers.getSetCookie().map(c => c.split(';')[0]).join('; '), headers: { 'cf-connecting-ip': '10.1.1.1' } });
  };
  const first = await login();
  assert.equal(first.headers.get('location'), '/welcome');
  const cookie = first.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const html = await (await h.request('/welcome', { cookie })).text();
  assert.match(html, /Welcome, /); assert.match(html, /one of the first 100 members/); assert.match(html, /Early Member<\/b> badge is now in your inventory/);
  assert.match(html, /In the future, you can use this badge for exclusive items/); assert.doesNotMatch(html.slice(html.indexOf('class="welcome"')).split('</main>')[0], /<script|style=/); // the page's own markup needs no inline script or style
  assert.equal((await login()).headers.get('location'), '/connections');
  assert.equal((await h.request('/welcome', { cookie })).status, 200); // still viewable later
});

test('the welcome is only for Early Members, never for alts or signed-out visitors', async () => {
  const h = await setup();
  assert.match((await h.request('/welcome')).headers.get('location'), /^\/signup/);
  await h.signIn('other', { ip: '10.0.0.1' });
  const alt = await h.signIn('troll', { ip: '10.0.0.1' });
  assert.equal((await h.request('/welcome', { cookie: alt.cookie })).headers.get('location'), '/connections');
  assert.equal((await h.query('SELECT * FROM inventory WHERE discord_id=?', [USERS.troll[0]])).length, 0);
});

test('a member flagged as an alt later loses sight of the badge', async () => {
  const h = await setup();
  const { cookie } = await h.signIn('troll', { ip: '10.4.4.1' });
  await h.client.execute({ sql: 'INSERT INTO alt_links VALUES (?,?,?)', args: [USERS.troll[0], USERS.other[0], 1] });
  assert.doesNotMatch(await (await h.request('/inventory', { cookie })).text(), /Early Member badge/);
});
