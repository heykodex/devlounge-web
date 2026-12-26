import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setup, STAFF, SITE } from './harness.mjs';
import { resolveStaff, joinNatural } from '../src/worker/staff-identity.mjs';

// Fake role IDs, as the real config would hold. The portal only ever sees them through the config object.
const id = n => String(700000000000000000n + BigInt(n));
const DEPTS = ['MODERATOR', 'EVENT_ORGANIZER', 'MARKETPLACE_STAFF', 'SCAM_ASSISTANCE', 'ADMINISTRATOR', 'CO_FOUNDER'];
const R = { access: {}, dept: {} };
let n = 1;
for (const k of ['BASE_STAFF', 'SENIOR_STAFF', 'INTERN', 'DEPARTMENT_HEAD', 'ADMINISTRATOR', 'EQUITY']) R.access[k] = id(n++);
for (const d of DEPTS) { R.dept[d] = {}; for (const r of d === 'CO_FOUNDER' ? ['BASE'] : ['TRIAL', 'BASE', 'SENIOR', 'HEAD']) R.dept[d][r] = id(n++); }
const NAMES = { MODERATOR: 'Moderator', EVENT_ORGANIZER: 'Event Team', MARKETPLACE_STAFF: 'Marketplace Staff', SCAM_ASSISTANCE: 'Scam Assistance', ADMINISTRATOR: 'Administrator', CO_FOUNDER: 'Co-founder' };
const config = { access: R.access, departments: R.dept, names: NAMES };
const d = (dept, rank) => R.dept[dept][rank];
const STAFF_ROLE = R.access.BASE_STAFF;

const ME = '200000000000000001';
const visible = html => html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<(style|svg)[\s\S]*?<\/\1>/g, '').replace(/<\/?(strong|em|span|a)\b[^>]*>/g, '').replace(/<[^>]+>/g, ' ')
  .replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/[\u2019]/g, "'").replace(/\s+/g, ' ').trim();
const pairs = res => res.headers.getSetCookie().map(c => c.split(';')[0]);
const live = cookies => cookies.filter(c => !c.endsWith('=')).join('; ');

async function world() {
  const h = await setup({ staffConfig: config });
  h.discord.profiles.set(ME, { username: 'kodex', global_name: 'Kodex', avatar: null });
  const roles = (...r) => h.discord.members.set(ME, r);
  /** Full Discord login from a fresh browser; returns the staff cookie. */
  async function login(user = ME, { jar = '' } = {}) {
    h.discord.oauthUser = { id: user, username: h.discord.profiles.get(user)?.username ?? 'someone', avatar: null };
    const start = await h.request(`${STAFF}/auth/discord`, { cookie: jar });
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const done = await h.request(`${STAFF}/auth/callback?code=abc&state=${state}`, { cookie: [...pairs(start), jar].filter(Boolean).join('; ') });
    return { start, state, done, cookie: live(pairs(done)) };
  }
  const home = async cookie => { const res = await h.request(`${STAFF}/`, { cookie }); const html = await res.text(); return { res, text: visible(html), who: html.match(/class="me">.*?<small>(.*?)<\/small>/s)?.[1] }; };
  return { h, roles, login, home };
}

// The ten scenarios from the brief. `expect` is the title line shown under the person's name in the sidebar.
const SCENARIOS = {
  A: ['A Senior Moderator only', [STAFF_ROLE, d('MODERATOR', 'SENIOR')], 'Senior Moderator'],
  B: ['Base and Senior Moderator', [STAFF_ROLE, d('MODERATOR', 'BASE'), d('MODERATOR', 'SENIOR')], 'Senior Moderator'],
  C: ['Trial Event Organizer and Senior Moderator', [STAFF_ROLE, d('EVENT_ORGANIZER', 'TRIAL'), d('MODERATOR', 'SENIOR')], 'Senior Moderator and Trial Event Team'],
  D: ['Head Moderator, Senior Event Organizer, Trial Marketplace', [STAFF_ROLE, d('MODERATOR', 'HEAD'), d('EVENT_ORGANIZER', 'SENIOR'), d('MARKETPLACE_STAFF', 'TRIAL')], 'Head Moderator, Senior Event Team and Trial Marketplace Staff'],
  E: ['Every rank in one department', [STAFF_ROLE, ...Object.values(R.dept.MODERATOR)], 'Head Moderator'],
};
for (const [key, [name, held, expect]] of Object.entries(SCENARIOS)) {
  test(`scenario ${key}: ${name}`, async () => {
    const { roles, login, home } = await world();
    roles(...held);
    const { cookie } = await login();
    const { res, text, who } = await home(cookie);
    assert.equal(res.status, 200);
    assert.ok(text.includes(`Welcome Back, Kodex!`), text);
    assert.equal(who, expect);
  });
}

test('titles follow the config order, not the order roles were granted', async () => {
  const { roles, login, home } = await world();
  roles(d('CO_FOUNDER', 'BASE'), d('SCAM_ASSISTANCE', 'BASE'), STAFF_ROLE, d('MODERATOR', 'TRIAL'), d('ADMINISTRATOR', 'HEAD'));
  assert.equal((await home((await login()).cookie)).who, 'Trial Moderator, Scam Assistance, Head Administrator and Co-founder');
});

test('scenario F: access role but no department is allowed, with no invented title', async () => {
  const { roles, login, home } = await world();
  roles(STAFF_ROLE);
  const { res, text, who } = await home((await login()).cookie);
  assert.equal(res.status, 200);
  assert.equal(who, 'DevLounge staff');
  assert.ok(!/Moderator|Event Team|Marketplace|Scam|Co-founder/.test(text), 'no department pages, no invented title');
});

test('scenario G: department roles without an access role are denied and told nothing about why', async () => {
  const { roles, login, home, h } = await world();
  roles(d('MODERATOR', 'HEAD'), d('EVENT_ORGANIZER', 'SENIOR'));
  const { done, cookie } = await login();
  assert.equal(done.status, 403);
  const body = visible(await done.text());
  assert.ok(body.includes("You don't have access."));
  assert.ok(body.includes('exclusively available to DevLounge staff members'));
  assert.ok(!/Moderator|Senior|role/i.test(body), 'must not reveal roles');
  assert.equal(cookie, '');
  assert.equal((await h.query('SELECT COUNT(*) c FROM staff_sessions'))[0].c, 0);
  assert.equal((await h.query('SELECT COUNT(*) c FROM users WHERE discord_id=?', [ME]))[0].c, 0, 'people without access are not stored');
});

test('every access role grants entry on its own, and a department role does not', async () => {
  for (const [name, roleId] of Object.entries(R.access)) {
    const { roles, login, home } = await world();
    roles(roleId);
    assert.equal((await home((await login()).cookie)).res.status, 200, name);
  }
});

test('scenario H: a promotion shows up on the next visit without logging in again', async () => {
  const { roles, login, home, h } = await world();
  roles(STAFF_ROLE, d('MODERATOR', 'BASE'));
  const { cookie } = await login();
  assert.equal((await home(cookie)).who, 'Moderator');
  roles(STAFF_ROLE, d('MODERATOR', 'SENIOR'), d('MARKETPLACE_STAFF', 'TRIAL'));
  assert.equal((await home(cookie)).who, 'Senior Moderator and Trial Marketplace Staff');
  const stored = JSON.stringify(await h.query('SELECT * FROM staff_sessions'));
  assert.ok(!/Moderator|SENIOR|Trial/.test(stored), 'no rank or title is stored');
});

test('scenario I: losing every access role revokes access and ends the session', async () => {
  const { roles, login, home, h } = await world();
  roles(STAFF_ROLE, d('MODERATOR', 'HEAD'));
  const { cookie } = await login();
  assert.equal((await home(cookie)).res.status, 200);
  roles(d('MODERATOR', 'HEAD')); // department role alone is not enough
  const denied = await home(cookie);
  assert.equal(denied.res.status, 403);
  assert.ok(denied.text.includes("You don't have access."));
  assert.equal((await h.query('SELECT COUNT(*) c FROM staff_sessions'))[0].c, 0);
  roles(STAFF_ROLE); // getting the role back does not resurrect the old session
  const after = await home(cookie);
  assert.ok(after.text.includes('Login with Discord') && !after.text.includes('Welcome'));
});

test('scenario J: coming back days later with the saved cookie is enough, and roles are rechecked', async () => {
  const { roles, login, home, h } = await world();
  roles(STAFF_ROLE, d('EVENT_ORGANIZER', 'BASE'));
  const { done, cookie } = await login();
  const set = done.headers.getSetCookie().find(c => c.startsWith('__Host-staff_session='));
  assert.match(set, /Max-Age=\d+/, 'persistent, not a session-only cookie');
  assert.match(set, /HttpOnly/); assert.match(set, /Secure/); assert.match(set, /SameSite=Lax/); assert.match(set, /Path=\//);
  assert.ok(!/Domain=/i.test(set));
  h.advance(10 * 86400);
  const calls = h.discord.calls.length;
  const back = await home(cookie);
  assert.equal(back.who, 'Event Team');
  assert.ok(h.discord.calls.length > calls, 'Discord was asked again');
  assert.ok(h.discord.calls.slice(calls).some(c => c.method === 'GET' && c.path.endsWith(`/members/${ME}`)));
});

test('sessions expire after 30 days of silence and never outlive 90 days', async () => {
  const { roles, login, home, h } = await world();
  roles(STAFF_ROLE);
  const { cookie } = await login();
  h.advance(31 * 86400);
  const gone = await home(cookie);
  assert.ok(gone.text.includes('Login with Discord'));
  const second = await login();
  for (let i = 0; i < 4; i++) { h.advance(29 * 86400); assert.equal((await home(second.cookie)).res.status, 200, `visit ${i}`); }
  h.advance(29 * 86400); // 145 days since login, though never idle for 30
  assert.ok((await home(second.cookie)).text.includes('Login with Discord'), 'absolute limit');
});

test('with no session the login page is shown, with a Discord button', async () => {
  const { home } = await world();
  const { res, text } = await home('');
  assert.equal(res.status, 200);
  assert.ok(text.includes('Login with Discord'));
});

test('a garbage or forged cookie is just logged out', async () => {
  const { home } = await world();
  for (const cookie of ['__Host-staff_session=nope', `__Host-staff_session=${'a'.repeat(64)}`, '__Host-staff_session=']) {
    const { res, text } = await home(cookie);
    assert.equal(res.status, 200);
    assert.ok(text.includes('Login with Discord'));
  }
});

test('Discord outage: fail safely, keep the session, never trust old roles, recover afterwards', async () => {
  const { roles, login, home, h } = await world();
  roles(STAFF_ROLE, d('MODERATOR', 'SENIOR'));
  const { cookie } = await login();
  h.discord.failures.set('GET /guilds/', { status: 500, code: 0 });
  const down = await home(cookie);
  assert.equal(down.res.status, 503);
  assert.ok(down.text.includes('Try again'));
  assert.ok(!down.text.includes('Welcome') && !down.text.includes('Moderator'));
  assert.equal((await h.query('SELECT COUNT(*) c FROM staff_sessions'))[0].c, 1, 'session survives an outage');
  const api = await h.request(`${STAFF}/api/me`, { cookie });
  assert.equal(api.status, 503);
  h.discord.failures.clear();
  assert.ok((await home(cookie)).text.includes('Senior Moderator'));
});

test('Discord outage during login does not log anyone in', async () => {
  const { roles, h, login } = await world();
  roles(STAFF_ROLE);
  h.discord.failures.set('GET /guilds/', { status: 500, code: 0 });
  const { done, cookie } = await login();
  assert.equal(done.status, 503);
  assert.equal(cookie, '');
  assert.equal((await h.query('SELECT COUNT(*) c FROM staff_sessions'))[0].c, 0);
});

test('someone who left the server loses access', async () => {
  const { roles, login, home, h } = await world();
  roles(STAFF_ROLE);
  const { cookie } = await login();
  h.discord.members.delete(ME);
  assert.equal((await home(cookie)).res.status, 403);
  assert.equal((await h.query('SELECT COUNT(*) c FROM staff_sessions'))[0].c, 0);
});

test('someone who is not in the server cannot log in', async () => {
  const { login, h } = await world();
  h.discord.members.delete(ME);
  assert.equal((await login()).done.status, 403);
});

test('repeated logins and both sites share one account row', async () => {
  const { roles, login, h } = await world();
  roles(STAFF_ROLE);
  const first = await login();
  await login(); await login(); // two more browsers
  assert.equal((await h.query('SELECT COUNT(*) c FROM users WHERE discord_id=?', [ME]))[0].c, 1);
  assert.equal((await h.query('SELECT COUNT(*) c FROM oauth_accounts WHERE provider_account_id=?', [ME]))[0].c, 1);
  assert.equal((await h.query('SELECT COUNT(*) c FROM staff_sessions'))[0].c, 3, 'one session per browser');
  await login(ME, { jar: first.cookie });
  assert.equal((await h.query('SELECT COUNT(*) c FROM staff_sessions'))[0].c, 3, 'logging in again on the same browser replaces its session');
  const site = await h.signIn('mod'); // a main-site login for another person still works
  assert.equal(site.res.status, 303);
});

test('username changes are picked up at login and display names come live from Discord', async () => {
  const { roles, login, home, h } = await world();
  roles(STAFF_ROLE);
  const { cookie } = await login();
  h.discord.profiles.set(ME, { username: 'kodex', global_name: 'Kodex the Great', avatar: 'a1b2c3d4e5f6a7b8' });
  const { text } = await home(cookie);
  assert.ok(text.includes('Welcome Back, Kodex the Great!'));
  const page = await (await h.request(`${STAFF}/`, { cookie })).text();
  assert.ok(page.includes(`cdn.discordapp.com/avatars/${ME}/a1b2c3d4e5f6a7b8.png`));
  h.discord.profiles.set(ME, { username: 'kodex', global_name: null, avatar: null });
  assert.ok((await home(cookie)).text.includes('kodex'), 'falls back to the username');
});

test('names are HTML-escaped', async () => {
  const { roles, login, h } = await world();
  roles(STAFF_ROLE);
  h.discord.profiles.set(ME, { username: 'x', global_name: '<img src=x onerror=alert(1)>"&', avatar: null });
  const { cookie } = await login();
  const html = await (await h.request(`${STAFF}/`, { cookie })).text();
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&amp;'));
});

test('login security: state must match, is single use, expires, and belongs to the staff portal', async () => {
  const { roles, login, h } = await world();
  roles(STAFF_ROLE);
  h.discord.oauthUser = { id: ME, username: 'kodex', avatar: null };
  const begin = async () => {
    const start = await h.request(`${STAFF}/auth/discord`);
    const url = new URL(start.headers.get('location'));
    return { url, state: url.searchParams.get('state'), jar: pairs(start).join('; ') };
  };
  const a = await begin();
  assert.equal(a.url.origin + a.url.pathname, 'https://discord.com/oauth2/authorize');
  assert.equal(a.url.searchParams.get('redirect_uri'), `${STAFF}/auth/callback`);
  assert.equal(a.url.searchParams.get('scope'), 'identify');
  assert.match(a.jar, /^__Host-staff_state=/);

  // Different browser (no state cookie): rejected.
  assert.equal((await h.request(`${STAFF}/auth/callback?code=x&state=${a.state}`)).status, 400);
  // Wrong state value: rejected.
  assert.equal((await h.request(`${STAFF}/auth/callback?code=x&state=${'0'.repeat(a.state.length)}`, { cookie: a.jar })).status, 400);
  // Discord reported an error (the person pressed Cancel).
  assert.equal((await h.request(`${STAFF}/auth/callback?error=access_denied&state=${a.state}`, { cookie: a.jar })).status, 400);
  // Works once, then the state is spent.
  const ok = await h.request(`${STAFF}/auth/callback?code=x&state=${a.state}`, { cookie: a.jar });
  assert.equal(ok.status, 303);
  assert.equal((await h.request(`${STAFF}/auth/callback?code=x&state=${a.state}`, { cookie: a.jar })).status, 400, 'replay');
  // Expired.
  const b = await begin(); h.advance(601);
  assert.equal((await h.request(`${STAFF}/auth/callback?code=x&state=${b.state}`, { cookie: b.jar })).status, 400);
  // A main-site state cannot be used on the staff portal, or the other way round.
  const site = await h.request('/auth/discord');
  const siteState = new URL(site.headers.get('location')).searchParams.get('state');
  assert.equal((await h.request(`${STAFF}/auth/callback?code=x&state=${siteState}`, { cookie: `__Host-staff_state=${siteState}` })).status, 400);
  const c = await begin();
  const cross = await h.request(`/auth/callback?code=x&state=${c.state}`, { cookie: `__Host-dl_state=${c.state}; __Host-dl_oauth=${c.state}` });
  assert.ok(cross.status >= 400, 'staff state rejected by the main site');
});

test('the Discord access token is revoked and never stored', async () => {
  const { roles, login, h } = await world();
  roles(STAFF_ROLE);
  await login();
  assert.ok(h.discord.calls.some(c => c.path === '/oauth2/token/revoke'));
  const dump = JSON.stringify(await Promise.all(['users', 'oauth_accounts', 'staff_sessions', 'oauth_states'].map(t => h.query(`SELECT * FROM ${t}`))));
  assert.ok(!dump.includes('"at"') && !dump.includes('oauth-secret'));
});

test('session tokens are stored hashed', async () => {
  const { roles, login, h } = await world();
  roles(STAFF_ROLE);
  const { cookie } = await login();
  const token = cookie.split('=')[1];
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(await h.query('SELECT * FROM staff_sessions')).includes(token));
});

test('logout needs the CSRF token, then ends the session everywhere', async () => {
  const { roles, login, home, h } = await world();
  roles(STAFF_ROLE);
  const { cookie } = await login();
  const page = await (await h.request(`${STAFF}/`, { cookie })).text();
  const csrf = page.match(/name="csrf" value="([a-f0-9]+)"/)[1];
  const post = (fields, headers = {}) => h.request(`${STAFF}/auth/logout`, { method: 'POST', cookie, headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields) });

  assert.equal((await post({})).status, 403, 'no token');
  assert.equal((await post({ csrf: 'f'.repeat(32) })).status, 403, 'wrong token');
  assert.equal((await post({ csrf }, { origin: 'https://evil.example' })).status, 403, 'foreign origin');
  assert.equal((await home(cookie)).res.status, 200, 'still logged in after the failed attempts');

  const out = await post({ csrf }, { origin: STAFF });
  assert.equal(out.status, 303);
  assert.match(out.headers.get('set-cookie'), /__Host-staff_session=;.*Max-Age=0/);
  assert.ok((await home(cookie)).text.includes('Login with Discord'), 'the old cookie is dead');
  assert.equal((await h.query('SELECT COUNT(*) c FROM staff_sessions'))[0].c, 0);
  assert.notEqual((await h.request(`${STAFF}/auth/logout`, { cookie })).status, 200, 'logout is not a GET');
});

test('protected API: 401 logged out, 403 revoked, never role IDs', async () => {
  const { roles, login, h } = await world();
  assert.equal((await h.request(`${STAFF}/api/me`)).status, 401);
  roles(STAFF_ROLE, d('MODERATOR', 'SENIOR'));
  const { cookie } = await login();
  const ok = await h.request(`${STAFF}/api/me`, { cookie });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.deepEqual(body.titles, ['Senior Moderator']);
  assert.equal(body.name, 'Kodex');
  assert.ok(!JSON.stringify(body).match(/\d{15,}/), 'no role or user IDs in the response');
  roles();
  const revoked = await h.request(`${STAFF}/api/me`, { cookie });
  assert.equal(revoked.status, 403);
  assert.ok(!JSON.stringify(await revoked.json()).includes('Moderator'));
});

test('a website session does not open the portal, and the portal does not expose the website', async () => {
  const { roles, h, home } = await world();
  roles(STAFF_ROLE);
  const site = await h.signIn('mod');
  assert.ok(site.cookie);
  assert.ok((await home(site.cookie)).text.includes('Login with Discord'));
  for (const path of ['/modlogs', '/history', '/signup', '/interactions', '/api/history', '/index.html', '/privacy', '/app-shell', '/nope']) {
    const res = await h.request(`${STAFF}${path}`);
    assert.equal(res.status, 404, `${path} on the staff host`);
  }
  assert.equal((await h.request(`${STAFF}/interactions`, { method: 'POST', body: '{}' })).status, 401, 'anonymous writes are refused');
  assert.notEqual((await h.request('/')).status, 404, 'main site still works');
});

test('only the portal assets are served on the staff host', async () => {
  const { h } = await world();
  for (const f of ['/staff.css', '/staff-app.css', '/staff.js']) assert.equal((await h.request(`${STAFF}${f}`)).status, 200, f);
  assert.equal((await h.request(`${STAFF}/styles.css`)).status, 404);
  assert.equal((await h.request(`${STAFF}/sitemap.xml`)).status, 404);
});

test('responses are private, uncacheable and locked down', async () => {
  const { roles, login, h } = await world();
  roles(STAFF_ROLE);
  const { cookie } = await login();
  for (const res of [await h.request(`${STAFF}/`), await h.request(`${STAFF}/`, { cookie }), await h.request(`${STAFF}/api/me`, { cookie })]) {
    assert.match(res.headers.get('cache-control'), /no-store/);
    assert.match(res.headers.get('x-robots-tag'), /noindex/);
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  }
  const page = await (await h.request(`${STAFF}/`, { cookie })).text();
  assert.deepEqual([...page.matchAll(/<script\b[^>]*>/gi)].map(m => m[0]), ['<script src="/staff.js" defer>'], 'one same-origin script, nothing inline');
  assert.ok(!/\sstyle=|\son\w+=/i.test(page), 'no inline styles or handlers');
});

test('the first page is the dashboard, and the welcome screen only plays when it is due', async () => {
  const { roles, login, h } = await world();
  roles(STAFF_ROLE, d('MODERATOR', 'BASE'));
  const { cookie } = await login();
  const first = await (await h.request(`${STAFF}/`, { cookie })).text();
  assert.ok(first.includes('class="welcome"') && first.includes('Welcome Back, Kodex!'));
  assert.ok(first.includes('Assigned Tasks') && first.includes('Documents') && first.includes('assets/logo.webp'));
  for (let i = 0; i < 3; i++) assert.ok(!(await (await h.request(`${STAFF}/`, { cookie })).text()).includes('class="welcome"'), 'a refresh does not replay it');
  h.advance(4 * 3600);
  assert.ok(!(await (await h.request(`${STAFF}/`, { cookie })).text()).includes('class="welcome"'), 'under the threshold');
  h.advance(4.6 * 3600);
  assert.ok((await (await h.request(`${STAFF}/`, { cookie })).text()).includes('class="welcome"'), 'after 4.5 hours away');
});

test('portal setup: placeholders grant nobody access and say so plainly', async () => {
  const placeholder = { access: { BASE_STAFF: 'CONFIGURE_ROLE_ID', EVENT: 'CONFIGURE_ROLE_ID' }, departments: { MODERATOR: { BASE: 'CONFIGURE_ROLE_ID' } }, names: NAMES };
  assert.equal(resolveStaff(['CONFIGURE_ROLE_ID'], placeholder).authorized, false, 'a placeholder is never matched');
  const h = await setup({ staffConfig: placeholder });
  h.discord.oauthUser = { id: ME, username: 'kodex', avatar: null };
  h.discord.members.set(ME, ['CONFIGURE_ROLE_ID']);
  const start = await h.request(`${STAFF}/auth/discord`);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const res = await h.request(`${STAFF}/auth/callback?code=x&state=${state}`, { cookie: pairs(start).join('; ') });
  assert.equal(res.status, 503);
  assert.equal((await h.query('SELECT COUNT(*) c FROM staff_sessions'))[0].c, 0);
});

test('the shipped config files have the shape the brief asks for', async () => {
  const access = (await import('../config/staff-roles.ts')).STAFF_ACCESS_ROLES;
  assert.deepEqual(Object.keys(access), ['BASE_STAFF', 'SENIOR_STAFF', 'INTERN', 'DEPARTMENT_HEAD', 'ADMINISTRATOR', 'EQUITY']);
  const dept = (await import('../config/department-roles.ts')).DEPARTMENT_ROLES;
  assert.deepEqual(Object.keys(dept).filter(k => k !== 'SUPPORT'), DEPTS);
  for (const k of [...DEPTS.slice(0, 5), 'SUPPORT']) assert.deepEqual(Object.keys(dept[k]), ['TRIAL', 'BASE', 'SENIOR', 'HEAD'], k);
  assert.deepEqual(Object.keys(dept.CO_FOUNDER), ['BASE']);
  for (const v of [...Object.values(access), ...Object.values(dept).flatMap(Object.values)]) assert.match(v, /^(CONFIGURE_ROLE_ID|\d{17,20})$/);
});

test('role IDs are only ever written in config/*.ts', () => {
  const walk = dir => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
  for (const file of walk(new URL('../src/worker', import.meta.url).pathname)) {
    assert.ok(!/\b\d{17,20}\b/.test(readFileSync(file, 'utf8')), `${file} contains something that looks like a Discord ID`);
  }
});

test('title wording', () => {
  assert.equal(joinNatural([]), '');
  assert.equal(joinNatural(['A']), 'A');
  assert.equal(joinNatural(['A', 'B']), 'A and B');
  assert.equal(joinNatural(['A', 'B', 'C']), 'A, B and C');
  assert.equal(joinNatural(['A', 'B', 'C', 'D']), 'A, B, C and D');
  assert.deepEqual(resolveStaff([STAFF_ROLE, d('SCAM_ASSISTANCE', 'TRIAL')], config).titles.map(t => t.label), ['Trial Scam Assistance']);
  assert.deepEqual(resolveStaff([STAFF_ROLE, d('ADMINISTRATOR', 'SENIOR'), d('CO_FOUNDER', 'BASE')], config).titles.map(t => t.label), ['Senior Administrator', 'Co-founder']);
});

test('portal housekeeping removes dead sessions', async () => {
  const { roles, login, h } = await world();
  roles(STAFF_ROLE);
  await login();
  h.advance(31 * 86400);
  await h.cron();
  assert.equal((await h.query('SELECT COUNT(*) c FROM staff_sessions'))[0].c, 0);
});

test('too many login attempts are slowed down', async () => {
  const { h } = await world();
  let last;
  for (let i = 0; i < 20; i++) last = await h.request(`${STAFF}/auth/discord`);
  assert.equal(last.status, 429);
});
