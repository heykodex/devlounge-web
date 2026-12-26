// Modlog pages, sign-in and member history. Records are seeded the way the DevLounge bot writes them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, USERS, ROLES, PNG } from './harness.mjs';

const NOTE = 'SECRET-STAFF-NOTE alt account suspected';
const troll = USERS.troll[0];
const count = async (t, table) => Number((await t.query(`SELECT COUNT(*) AS n FROM ${table}`))[0].n);

test('a modlog opens from its link, hides staff-only data, and staff see everything', async () => {
  const t = await setup();
  const { id, evidence } = await t.seed({
    evidence: ['link', 'image'], removed: ['link'], note: NOTE,
    edits: [{ changes: { reason: { from: 'Spamming invite links', to: 'Spamming invite links in #help' } }, reason: 'clarified' }],
  });

  const view = await t.request(`/modlogs/${id}`);
  const html = await view.text();
  assert.equal(view.status, 200);
  assert.match(view.headers.get('x-robots-tag'), /noindex/);
  assert.equal(view.headers.get('referrer-policy'), 'no-referrer');
  for (const part of ['troll', 'Spamming invite links', 'mira', 'https://example.com/proof', 'Active']) assert.ok(html.includes(part), part);
  assert.ok(!html.includes('SECRET-STAFF-NOTE') && !html.includes('Staff only') && !html.includes('clarified'), 'staff data stays private');
  assert.ok(!html.includes('Removed (staff only)'));

  const image = await t.request(`/modlogs/${id}/evidence/${evidence[1]}`);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.match(image.headers.get('content-security-policy'), /sandbox/);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG);
  assert.equal((await t.request(`/modlogs/${id}/evidence/${'0'.repeat(32)}`)).status, 404);

  // A note is not a page, and neither is a made-up ID.
  const [note] = await t.query('SELECT id FROM moderation_notes');
  assert.equal((await t.request(`/modlogs/${note.id}`)).status, 404);

  // Staff, signed in, see notes, edit history and removed evidence.
  const staff = await t.signIn('mod');
  const staffView = await (await t.request(`/modlogs/${id}`, { cookie: staff.cookie })).text();
  assert.ok(staffView.includes(NOTE) && staffView.includes('clarified') && staffView.includes('Removed (staff only)') && staffView.includes('in #help'));

  // Losing the staff role removes access at once.
  t.discord.members.set(USERS.mod[0], []);
  assert.ok(!(await (await t.request(`/modlogs/${id}`, { cookie: staff.cookie })).text()).includes('SECRET'));
});

test('record states: expired, permanent, failed and pending records, and removed evidence', async () => {
  const t = await setup();
  const mute = await t.seed({ action: 'mute', duration: 3600, issuedAt: t.now() - 7200 });
  assert.match(await (await t.request(`/modlogs/${mute.id}`)).text(), /tag-expired/, 'shown as expired even before the DevLounge bot’s job runs');
  const ban = await t.seed({ action: 'ban', target: 'other' });
  assert.match(await (await t.request(`/modlogs/${ban.id}`)).text(), /Permanent/);
  for (const status of ['failed', 'pending']) {
    const hidden = await t.seed({ status });
    assert.equal((await t.request(`/modlogs/${hidden.id}`)).status, 404, `${status} records are not public`);
  }
  const withImage = await t.seed({ evidence: ['link'], removed: ['image'] });
  assert.equal((await t.request(`/modlogs/${withImage.id}/evidence/${withImage.evidence[1]}`)).status, 404, 'removed evidence is staff only');
  const staff = await t.signIn('mod');
  assert.equal((await t.request(`/modlogs/${withImage.id}/evidence/${withImage.evidence[1]}`, { cookie: staff.cookie })).status, 200);
});

test('reasons and links cannot inject markup', async () => {
  const t = await setup();
  const { id } = await t.seed({ reason: '<script>alert(1)</script> [free nitro](https://evil.example) @everyone' });
  await t.client.execute({ sql: "UPDATE moderation_evidence SET url='https://example.com/?a=\"><img>' WHERE record_id=?", args: [id] });
  const html = await (await t.request(`/modlogs/${id}`)).text();
  assert.ok(!html.includes('<script>alert') && !html.includes('"><img>'));
});

test('signing in shows only your own history, and private notes stay private', async () => {
  const t = await setup();
  const { id } = await t.seed({ note: NOTE });
  const { res, cookie } = await t.signIn('troll');
  assert.equal(res.headers.get('location'), '/history');
  assert.match(res.headers.getSetCookie()[0], /__Host-dl_session=.*HttpOnly/);
  const history = await (await t.request('/history', { cookie })).text();
  assert.ok(history.includes(`/modlogs/${id}`) && history.includes('Spamming invite links'));
  const api = await (await t.request('/api/me/history', { cookie })).json();
  assert.deepEqual(api.records.map(r => r.id), [id]);
  for (const path of [`/modlogs/${id}`, '/history', '/api/me/history']) assert.ok(!(await (await t.request(path, { cookie })).text()).includes('SECRET'), path);
});

test('history is isolated per account and there is no directory', async () => {
  const t = await setup();
  const { id } = await t.seed({ reason: 'only-troll' });
  const { cookie } = await t.signIn('other');
  for (const path of ['/history', `/history?discord_id=${troll}`, `/api/me/history?user=${troll}`]) {
    const body = await (await t.request(path, { cookie })).text();
    assert.ok(!body.includes('only-troll') && !body.includes(id), path);
  }
  assert.match(await (await t.request('/history', { cookie })).text(), /You’re all clear/);
  for (const path of ['/modlogs', '/modlogs/', `/modlogs/${'0'.repeat(32)}`, '/modlogs/1', '/app-shell']) assert.equal((await t.request(path)).status, 404, path);
  assert.equal((await t.request('/history')).status, 303);
  assert.equal((await t.request('/api/me/history')).status, 401);
});

test('OAuth: state checks, expiry, account protection, open redirects and logout', async () => {
  const t = await setup();
  const first = await t.signIn('troll');
  const callback = (state, cookie) => t.request(`/auth/callback?code=abc&state=${state}`, { cookie });
  assert.equal((await callback(first.state, first.jar)).status, 400, 'state is single use');
  assert.equal((await callback('f'.repeat(64), 'x=1')).status, 400, 'state must match the browser');

  const start = await t.request('/auth/discord?return=https://evil.example');
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  assert.equal((await t.query('SELECT return_to FROM oauth_states'))[0].return_to, '/history');
  t.advance(601);
  assert.match(await (await callback(state, start.headers.getSetCookie()[0].split(';')[0])).text(), /expired/);

  const hijack = await t.signIn('other', { cookie: first.cookie });
  assert.equal(hijack.res.status, 400, 'cannot swap the Discord account on a live session');
  assert.equal(await count(t, 'oauth_accounts'), 1);

  assert.equal((await t.request('/auth/logout', { method: 'POST', cookie: first.cookie, body: new URLSearchParams({ csrf: 'wrong' }) })).status, 403);
  const [{ csrf_token }] = await t.query('SELECT csrf_token FROM sessions');
  assert.equal((await t.request('/auth/logout', { method: 'POST', cookie: first.cookie, body: new URLSearchParams({ csrf: csrf_token }) })).status, 303);
  assert.equal((await t.request('/history', { cookie: first.cookie })).status, 303);

  const again = await t.signIn('troll');
  t.advance(15 * 86400);
  assert.equal((await t.request('/api/me/history', { cookie: again.cookie })).status, 401, 'sessions expire');
});

test('the scheduled job cleans up the website’s own old rows', async () => {
  const t = await setup();
  await t.signIn('troll');
  t.advance(15 * 86400);
  await t.cron();
  assert.equal(await count(t, 'sessions'), 0);
  assert.equal(await count(t, 'oauth_states'), 0);
});

test('rate limits and unconfigured deployments', async () => {
  const t = await setup();
  let last;
  for (let i = 0; i < 16; i++) last = await t.request('/auth/discord');
  assert.equal(last.status, 429);
  const res = await t.app.fetch(new Request('https://devlounge.cc/history'), { ASSETS: t.env.ASSETS }, t.execution);
  assert.equal(res.status, 503);
  assert.equal((await t.app.fetch(new Request('https://devlounge.cc/'), { ASSETS: t.env.ASSETS }, t.execution)).status, 200);
});
