import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS } from './harness.mjs';
import { world, d, BASE } from './dash-harness.mjs';
import { networkOf, discordCreated } from '../src/worker/verify-checks.mjs';

const ROLE = '600000000000000005', env = { VERIFIED_ROLE_ID: ROLE, BLOXLINK_API_KEY: 'blox-key' };
const id = key => USERS[key][0];
const gotRole = (h, who) => h.discord.did('PUT', new RegExp(`/members/${who}/roles/${ROLE}$`)).length > 0;
const status = async (h, who) => (await h.query('SELECT status FROM verify_checks WHERE discord_id=?', [who]))[0]?.status;
const kinds = async (h, who) => JSON.parse((await h.query('SELECT signals FROM verify_checks WHERE discord_id=?', [who]))[0].signals).map(s => s.kind);
const browserOf = jar => jar.split('; ').find(c => c.startsWith('__Host-dl_browser='));
/** A Discord ID made this many days before now. */
const freshId = (h, days) => String((BigInt((h.now() - days * 86400) * 1000) - 1420070400000n) << 22n);

test('an IPv6 home network is recognised when the address changes, and different homes stay apart', () => {
  assert.equal(networkOf('2001:db8:1:2:aaaa::1'), networkOf('2001:0db8:0001:0002:bbbb:cccc:dddd:eeee'));
  assert.notEqual(networkOf('2001:db8:1:2::1'), networkOf('2001:db8:1:3::1'));
  assert.equal(networkOf('2001:db8::5'), '2001:db8:0:0::/64');
  assert.equal(networkOf('::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(networkOf('192.0.2.1'), '192.0.2.1');
  assert.equal(networkOf(null), null);
  assert.equal(Math.floor(discordCreated('175928847299117063')), 1462015105);
});

test('Bloxlink finds the Roblox account on its own, with the key only in the header', async () => {
  const h = await setup({ env });
  h.discord.links.set(id('other'), '156'); h.discord.roblox.set('156', { name: 'builderman', created: '2006-03-08T17:17:52.9Z' });
  const { cookie } = await h.signIn('other', { ip: '10.0.0.1' });
  const html = await (await h.request('/connections', { cookie })).text();
  assert.match(html, /You’re verified/); assert.match(html, /builderman/); assert.ok(!html.includes('blox-key'));
  assert.equal(h.discord.bloxlink[0].key, 'blox-key');
  assert.match(h.discord.bloxlink[0].path, new RegExp(`^/v4/public/guilds/\\d+/discord-to-roblox/${id('other')}$`));
  await h.signIn('other', { ip: '10.0.0.1' });
  assert.equal(h.discord.bloxlink.length, 1, 'a known link isn’t looked up again for a week');
  h.advance(8 * 86400); await h.signIn('other', { ip: '10.0.0.1' });
  assert.equal(h.discord.bloxlink.length, 2);
});

test('the same Roblox account on a second Discord is held, even on another network and browser', async () => {
  const h = await setup({ env });
  for (const k of ['other', 'troll']) h.discord.links.set(id(k), '156');
  await h.signIn('other', { ip: '10.0.0.1' });
  const { cookie } = await h.signIn('troll', { ip: '10.0.0.2' });
  assert.equal(await status(h, id('troll')), 'held'); assert.deepEqual(await kinds(h, id('troll')), ['roblox']);
  assert.ok(gotRole(h, id('other'))); assert.ok(!gotRole(h, id('troll')));
  const html = await (await h.request('/connections', { cookie })).text();
  assert.match(html, /quick look at your account/); assert.ok(!/You’re verified/.test(html));
  assert.ok(!html.includes(id('other')) && !/same roblox/i.test(html), 'it never says what matched or with whom');
  // The main account isn't held because of its own alt
  await h.signIn('other', { ip: '10.0.0.3' }); assert.equal(await status(h, id('other')), 'passed');
  // Moving to a different Roblox account doesn't undo it
  h.discord.links.set(id('troll'), '999'); h.advance(8 * 86400); await h.signIn('troll', { ip: '10.0.0.4' });
  assert.equal(await status(h, id('troll')), 'held');
});

test('a Roblox account someone used before still counts', async () => {
  const h = await setup({ env });
  h.discord.links.set(id('other'), '156'); await h.signIn('other', { ip: '10.0.0.1' });
  h.advance(8 * 86400); h.discord.links.set(id('other'), '157'); await h.signIn('other', { ip: '10.0.0.1' });
  h.discord.links.set(id('troll'), '156'); await h.signIn('troll', { ip: '10.0.0.2' });
  assert.equal(await status(h, id('troll')), 'held');
});

test('the same browser is recognised after logging out and changing network', async () => {
  const h = await setup({ env });
  const main = await h.signIn('other', { ip: '10.0.0.1' });
  await h.signIn('troll', { ip: '10.0.0.2', cookie: browserOf(main.cookie) });
  assert.deepEqual(await kinds(h, id('troll')), ['browser']);
  assert.ok(!gotRole(h, id('troll')));
});

test('an older network is remembered for 30 days, IPv6 households match, and nothing readable is stored', async () => {
  const h = await setup({ env });
  await h.signIn('other', { ip: '2001:db8:1:2::1' }); await h.signIn('other', { ip: '10.5.5.5' }); // now on phone data
  await h.signIn('troll', { ip: '2001:db8:1:2::ffff' });
  assert.deepEqual(await kinds(h, id('troll')), ['network']);
  assert.ok(!JSON.stringify(await h.query('SELECT * FROM seen_networks')).includes('2001'));
  h.advance(31 * 86400); await h.signIn('mod', { ip: '2001:db8:1:2::3' });
  assert.equal(await status(h, id('mod')), 'passed');
  await h.cron();
  assert.equal((await h.query('SELECT * FROM seen_networks WHERE discord_id=?', [id('other')])).length, 0);
});

test('someone who is already verified isn’t held for visiting a friend, only listed for staff', async () => {
  const h = await setup({ env });
  await h.signIn('other', { ip: '10.0.0.1' }); await h.signIn('mod', { ip: '10.0.0.2' });
  await h.signIn('mod', { ip: '10.0.0.1' });
  assert.equal(await status(h, id('mod')), 'passed'); assert.deepEqual(await kinds(h, id('mod')), ['network']);
  assert.equal((await h.query('SELECT * FROM alt_links')).length, 0);
});

test('one unusual thing is fine, a new Discord account on a VPN is held, and a shared VPN address links no one', async () => {
  const h = await setup({ env });
  const join = async (discordId, options) => { h.discord.oauthUser = null; USERS.x = [discordId, 'x']; h.discord.members.set(discordId, []); return h.signIn('x', options); };
  await h.signIn('other', { ip: '10.0.0.1', network: 'M247 Europe SRL' });
  await h.signIn('troll', { ip: '10.0.0.1', network: 'M247 Europe SRL' });
  assert.equal(await status(h, id('troll')), 'passed');
  const young = freshId(h, 2), younger = freshId(h, 1);
  await join(young, { ip: '10.0.0.5' }); assert.equal(await status(h, young), 'passed');
  await join(younger, { ip: '10.0.0.6', network: 'NordVPN S.A.' });
  assert.equal(await status(h, younger), 'held'); assert.deepEqual(await kinds(h, younger), ['new-discord', 'vpn']);
  assert.equal((await h.query('SELECT * FROM alt_links')).length, 0);
  delete USERS.x;
});

test('when Roblox is required the role waits for it, and “I’ve linked it” finishes', async () => {
  const h = await setup({ env: { ...env, REQUIRE_ROBLOX: 'true' } });
  const { cookie } = await h.signIn('other', { ip: '10.0.0.1' });
  const html = await (await h.request('/connections', { cookie })).text();
  assert.match(html, /One step left/); assert.match(html, /href="https:\/\/blox\.link\/verify"/); assert.ok(!gotRole(h, id('other')));
  const csrf = html.match(/name="csrf" value="([a-f0-9]+)"/)[1];
  const post = (token = csrf, headers = {}) => h.request('/connections', { method: 'POST', cookie, headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '10.0.0.1', ...headers }, body: new URLSearchParams({ csrf: token }) });
  assert.equal((await post('nope')).status, 403); assert.equal((await post(csrf, { origin: 'https://evil.example' })).status, 403);
  assert.match((await post()).headers.get('location'), /roblox=none/); assert.ok(!gotRole(h, id('other')));
  h.discord.bloxlinkReply = () => Response.json({ error: 'You have reached your API key limit for today.' }, { status: 429 });
  assert.match((await post()).headers.get('location'), /roblox=busy/); assert.ok(!gotRole(h, id('other')));
  h.discord.bloxlinkReply = () => Response.json({ robloxID: '156' });
  assert.equal((await post()).headers.get('location'), '/connections'); assert.ok(gotRole(h, id('other')));
  let last; for (let i = 0; i < 3; i++) last = await post();
  assert.equal(last.status, 429);
});

test('without a requirement a Bloxlink outage doesn’t block anyone', async () => {
  const h = await setup({ env });
  h.discord.bloxlinkReply = () => { throw new Error('down'); };
  assert.equal((await h.signIn('other', { ip: '10.0.0.1' })).res.status, 303);
  assert.ok(gotRole(h, id('other')));
});

test('staff: moderators review, trials only look, a decision is saved, and it lasts', async () => {
  const { h, as } = await world(env);
  await h.signIn('other', { ip: '198.51.100.7' });
  const mod = await as(1, 'Mina', BASE, d('MODERATOR', 'BASE')), trial = await as(2, 'Tia', BASE, d('MODERATOR', 'TRIAL')), event = await as(3, 'Eve', BASE, d('EVENT_ORGANIZER', 'HEAD'));
  await h.seed({ target: 'other', action: 'ban' });
  await h.signIn('troll', { ip: '198.51.100.7' });

  assert.equal((await event.get('/mod/verification')).status, 403);
  const page = await mod.get('/mod/verification');
  assert.match(page.text, /troll/); assert.match(page.text, /Same network as other/); assert.match(page.text, /Banned now/);
  assert.ok(!page.html.includes('198.51.100.7'), 'no addresses');
  assert.match((await mod.get('/notifications')).text, /An account needs a check/);
  const look = await trial.get('/mod/verification');
  assert.match(look.text, /troll/); assert.ok(!/Let them in/.test(look.text));
  const path = `/mod/verification/${id('troll')}`;
  assert.equal((await trial.post(`${path}/allow`)).status, 403);
  assert.equal((await mod.post('/mod/verification/123/allow')).status, 404);

  assert.match((await mod.post(`${path}/deny`)).flash, /marked as an alt/);
  assert.equal(await status(h, id('troll')), 'denied');
  await h.signIn('troll', { ip: '10.9.9.9' }); assert.equal(await status(h, id('troll')), 'denied'); assert.ok(!gotRole(h, id('troll')));

  assert.match((await mod.post(`${path}/allow`)).flash, /is verified/);
  assert.ok(gotRole(h, id('troll'))); assert.equal(h.discord.dms.at(-1).to, id('troll'));
  assert.equal((await h.query('SELECT * FROM alt_links')).length, 0);
  await h.signIn('troll', { ip: '198.51.100.7' }); await h.signIn('other', { ip: '198.51.100.7' });
  assert.equal(await status(h, id('troll')), 'cleared', 'the same match doesn’t come back');
  assert.deepEqual(await kinds(h, id('other')), [], 'in either direction');
  assert.equal((await h.query("SELECT * FROM staff_audit_logs WHERE action LIKE 'verification.%'")).length, 2);
});

test('staff can’t decide about themselves, and two accounts can’t be each other’s alt', async () => {
  const { h, as } = await world(env);
  const mod = await as(1, 'Mina', BASE, d('MODERATOR', 'BASE'));
  await h.signIn('other', { ip: '10.0.0.1' }); await h.signIn('troll', { ip: '10.0.0.1' });
  await h.client.execute({ sql: 'INSERT INTO verify_checks (discord_id, username, status, created_at, updated_at) VALUES (?,?,?,0,0)', args: [mod.id, 'mina', 'held'] });
  assert.match((await mod.post(`/mod/verification/${mod.id}/allow`)).flash, /Someone else has to decide/);
  await h.client.execute({ sql: 'UPDATE verify_checks SET signals=? WHERE discord_id=?', args: [JSON.stringify([{ kind: 'network', other: id('troll') }]), id('other')] });
  assert.match((await mod.post(`/mod/verification/${id('other')}/deny`)).flash, /already marked as an alt of this one/);
});

test('accounts the old check blocked are in the queue after the update', async () => {
  const { createClient } = await import('@libsql/client'), { readdirSync, readFileSync, mkdtempSync } = await import('node:fs'), { tmpdir } = await import('node:os');
  const c = createClient({ url: `file:${mkdtempSync(`${tmpdir()}/mig-`)}/db.sqlite` }), dir = new URL('../migrations/', import.meta.url);
  const files = readdirSync(dir).sort(), at = files.findIndex(f => f.startsWith('0019'));
  for (const f of files.slice(0, at)) await c.executeMultiple(readFileSync(new URL(f, dir), 'utf8'));
  await c.execute("INSERT INTO alt_links VALUES ('5','6',42)");
  await c.executeMultiple(readFileSync(new URL(files[at], dir), 'utf8'));
  const { rows } = await c.execute('SELECT * FROM verify_checks');
  assert.equal(rows.length, 1); assert.equal(rows[0].status, 'held'); assert.deepEqual(JSON.parse(rows[0].signals), [{ kind: 'network', other: '6' }]);
});
