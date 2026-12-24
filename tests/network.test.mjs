// /cross-posting with the DevLounge Network API stubbed at the HTTP boundary.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { ACTION_NAMES, networkConfig, video } from '../src/worker/network.mjs';
import { GUIDES } from '../src/worker/network-docs.mjs';
import { setup, SITE, USERS } from './harness.mjs';

const SECRET = 'a-shared-secret-that-is-long-enough-1234';
const ON = { NETWORK_API_URL: 'https://network.test', NETWORK_API_SECRET: SECRET };
const OPEN = { policy: { version: 3, body: 'Be honest <b>always</b>' }, categories: [], communities: 2, inviteUrl: 'https://discord.com/oauth2/authorize?client_id=1', announcements: [] };
const PARTNER = { id: 'P1', name: '<img src=x>', icon: null, guild_id: '900000000000000009', status: 'active', integration_status: 'ok', paused_at: null, test_mode: 0, access: 'manage' };

async function start(routes = {}) {
  const s = await setup({ env: ON }), calls = [];
  const all = { 'GET /public': OPEN, 'GET /v1/me': { userId: USERS.boss[0], networkRole: 'none', partners: [PARTNER] }, 'GET /v1/me/listings': { total: 0, items: [] }, ...routes };
  s.discord.network = async req => {
    const url = new URL(req.url), key = `${req.method} ${url.pathname}`;
    calls.push({ key, token: req.headers.get('authorization'), body: req.body ? await req.json() : undefined });
    const hit = all[key];
    if (hit instanceof Error) throw hit;
    if (hit instanceof Response) return hit.clone();
    return hit ? Response.json(hit) : Response.json({ error: { code: 'not_found', message: 'Not found.' } }, { status: 404 });
  };
  const { cookie } = await s.signIn('boss');
  const csrf = (await s.query('SELECT csrf_token FROM sessions'))[0].csrf_token;
  const post = (fields, headers = {}) => s.request('/cross-posting/do', { method: 'POST', cookie, headers: { origin: SITE, 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams({ csrf, ...fields }) });
  return { ...s, calls, cookie, csrf, post, open: path => s.request(path, { cookie }) };
}
const flash = res => JSON.parse(decodeURIComponent(res.headers.getSetCookie().find(c => c.startsWith('__Host-dl_net=')).split(';')[0].slice(14)));

test('not connected: introduction and guides work, the dashboard says so', async () => {
  const s = await setup();
  assert.match(await (await s.request('/cross-posting')).text(), /isn’t connected yet/);
  for (const g of GUIDES) assert.equal((await s.request(`/cross-posting/docs/${g.slug}`)).status, 200);
  assert.equal((await s.request('/cross-posting/listings')).status, 503);
  assert.equal((await s.request('/cross-posting/do', { method: 'POST' })).status, 405);
  assert.equal(networkConfig({ ...ON, NETWORK_API_URL: 'http://network.test' }), null, 'a remote address must be HTTPS');
  assert.equal(networkConfig({ ...ON, NETWORK_API_SECRET: 'short' }), null);
  assert(networkConfig({ ...ON, NETWORK_API_URL: 'http://127.0.0.1:8080' }));
});

test('the Marketplace Policy is public, complete and final', async () => {
  const s = await setup(), html = await (await s.request('/cross-posting/policy')).text();
  assert.match(html, /<h1>DevLounge Network Marketplace Policy<\/h1>/);
  assert.match(html, /<p>Version 1\.0<\/p>/);
  assert.doesNotMatch(html, /\bdraft\b/i);
  assert.equal(html.match(/<h2>\d\. /g).length, 9);
  assert.match(html, /<td><strong>Hiring<\/strong><\/td><td>Paid work/);
  assert.match(html, /<strong>Stolen work<\/strong><\/p>\s*<ul><li>Selling/);
  assert.doesNotMatch(html.slice(html.indexOf('n-prose')), /\*\*|\| ---|^#/m);
  for (const from of ['', '/docs/marketplace-rules', '/policy']) assert.match(await (await s.request(`/cross-posting${from}`)).text(), /href="\/cross-posting\/policy"/);
  const on = await start({ 'GET /v1/joinable': [] });
  assert.match(await (await on.open('/cross-posting/apply')).text(), /short version\. The <a[^>]*policy">/);
  assert.equal((await on.open('/cross-posting/policy')).status, 200);
});

test('signing in returns to the page, and only to our own pages', async () => {
  const s = await start();
  const res = await s.request('/cross-posting/listings/DLN-ABC');
  assert.equal(res.headers.get('location'), '/signup?return=%2Fcross-posting%2Flistings%2FDLN-ABC');
  for (const [path, want] of [['/cross-posting/listings', '/cross-posting/listings'], ['/cross-posting//evil.test', '/history'], ['/cross-posting/../x', '/history']])
    assert.equal((await s.request(`/signup?return=${encodeURIComponent(path)}`, { cookie: s.cookie })).headers.get('location'), want);
});

test('requests carry a short-lived signed ID and nothing else', async () => {
  const s = await start();
  assert.equal((await s.open('/cross-posting')).status, 200);
  const [version, payload, signature] = s.calls.find(c => c.key === 'GET /v1/me').token.replace('Bearer ', '').split('.');
  assert.equal(signature, createHmac('sha256', SECRET).update(`${version}.${payload}`).digest('base64url'));
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.deepEqual({ ...claims, exp: claims.exp - s.now() }, { aud: 'devlounge-network', sub: USERS.boss[0], exp: 60 });
});

test('text from the network is escaped, and the secret never reaches the page', async () => {
  const s = await start({ 'GET /v1/joinable': [{ id: '900000000000000010', name: '"><script>1</script>', icon: 'x' }] });
  for (const path of ['', '/communities', '/apply', '/docs/marketplace-rules']) {
    const res = await s.open(`/cross-posting${path}`), html = await res.text();
    assert.equal(res.status, 200, path);
    assert.doesNotMatch(html, /<img src=x>|<script>1|<b>always|a-shared-secret| style="| onclick=/);
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  }
});

test('answers from the network become plain pages', async () => {
  for (const [reply, status] of [[new Error('down'), 503], [Response.json({}, { status: 500 }), 503], [Response.json({}, { status: 401 }), 503], [Response.json({}, { status: 403 }), 403], [Response.json({}, { status: 429 }), 429], [new Response('<html>'), 503]]) {
    const s = await start({ 'GET /v1/me': reply });
    assert.equal((await s.open('/cross-posting/communities')).status, status);
    assert.equal((await s.open('/cross-posting/docs')).status, 200, 'guides still work');
  }
});

test('changes need our own form, a matching token and a known action', async () => {
  const s = await start({ 'POST /v1/partners/P1/pause': { ok: true } });
  const pause = { action: 'pause', partner: 'P1' };
  assert.equal((await s.post({ ...pause, csrf: 'wrong' })).status, 403);
  assert.equal((await s.post(pause, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await s.request('/cross-posting/do', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'action=pause' })).status, 403);
  assert.equal(flash(await s.post({ action: 'constructor' })).ok, false);
  assert.equal(flash(await s.post({ ...pause, partner: '../admin' })).ok, false);
  assert(!s.calls.some(c => c.key.startsWith('POST')), 'nothing was sent');
  const res = await s.post({ ...pause, return: 'https://evil.test/' });
  assert.equal(res.headers.get('location'), '/cross-posting');
  assert.deepEqual(flash(res), { ok: true, text: 'Sharing is paused.' });
});

test('anything hard to undo needs a tick, checked on the server', async () => {
  const s = await start();
  const fields = { partner: 'P1', listing: 'DLN-1', report: 'R1', uphold: 'yes', decision: 'remove', user: '900000000000000011', role: 'admin' };
  const risky = ['goLive', 'disconnect', 'withdraw', 'decide', 'resolveReport', 'deleteMyData', 'suspend', 'policy', 'role', 'restrict'];
  for (const action of risky) { assert(ACTION_NAMES.includes(action)); assert.equal(flash(await s.post({ ...fields, action })).text, 'Tick the box to confirm.', action); }
  assert(!s.calls.some(c => /^(POST|PUT|DELETE)/.test(c.key)));
});

test('a refusal is explained, and an unknown outcome is not called a failure', async () => {
  const refuse = Response.json({ error: { code: 'not_ready', message: 'Not ready:\n- choose a category with /network' } }, { status: 409 });
  let s = await start({ 'PATCH /v1/partners/P1/settings': refuse });
  assert.equal(flash(await s.post({ action: 'goLive', partner: 'P1', confirm: 'on' })).text, 'Not ready:\n- choose a category');
  s = await start({ 'POST /v1/partners/P1/pause': new Error('timeout') });
  assert.match(flash(await s.post({ action: 'pause', partner: 'P1' })).text, /didn’t confirm that change/);
});

test('listing cards: a toggle, the permissions that are missing, and a safe link', async () => {
  const channel = missing => ({ id: '900000000000000010', name: 'market', kind: 'text', missing: { source: [], destination: [], both: [], review: [], contact: [], cards: missing } });
  const detail = (over, cardsUrl) => ({ partner: { ...PARTNER, name: 'Alpha', ...over }, channels: [{ channel_id: '900000000000000010', name: 'market', kind: 'text', direction: 'source', category: null }], categories: [], rules: [], moderators: [], missing: [], cardsUrl });
  const page = async (over, missing, url) => {
    const s = await start({ 'GET /v1/partners/P1': detail(over, url), 'GET /v1/partners/P1/activity': { events: [], failures: [] }, 'GET /v1/partners/P1/stats': { sentByStatus: {} }, 'GET /v1/categories': [], 'GET /v1/partners/P1/channel-options': [channel(missing)], 'PATCH /v1/partners/P1/settings': { ok: true } });
    const res = await s.open('/cross-posting/communities/P1');
    assert.equal(res.status, 200);
    return { s, html: await res.text() };
  };
  const off = await page({ listing_cards: 0 }, ['Manage Messages'], 'https://discord.com/oauth2/authorize?x=1');
  assert.match(off.html, /Turn on listing cards/); assert.doesNotMatch(off.html, /Add the permissions/);
  assert.equal(flash(await off.s.post({ action: 'listingCards', partner: 'P1', on: 'yes' })).text, 'Listing cards are on.');
  assert.deepEqual(off.s.calls.at(-1).body, { listing_cards: true });
  const on = await page({ listing_cards: 1 }, ['Manage Messages'], 'https://discord.com/oauth2/authorize?x=1');
  assert.match(on.html, /#market \(Manage Messages\)/); assert.match(on.html, /Turn off listing cards/); assert.match(on.html, /Add the permissions/);
  assert.doesNotMatch((await page({ listing_cards: 1 }, ['Manage Messages'], 'javascript:alert(1)')).html, /javascript:alert/);
});

test('the video tutorial: the page may play it, and it loads in parts', async () => {
  const s = await setup();
  const page = await s.request('/cross-posting/docs/tutorial');
  assert.match(page.headers.get('content-security-policy'), /media-src 'self'/);
  assert.match(await page.text(), /<video[^>]*controls/);
  assert.doesNotMatch((await s.request('/cross-posting/docs/channels')).headers.get('content-security-policy'), /media-src/);
  const assets = { fetch: async () => new Response('0123456789', { headers: { 'content-type': 'video/mp4' } }) };
  const get = async range => { const r = await video(new Request('https://devlounge.cc/assets/network-tutorial.mp4', { headers: range ? { range } : {} }), assets); return [r.status, r.headers.get('content-range'), await r.text()]; };
  assert.deepEqual(await get(), [200, null, '0123456789']);
  assert.deepEqual(await get('bytes=0-1'), [206, 'bytes 0-1/10', '01']);
  assert.deepEqual(await get('bytes=7-'), [206, 'bytes 7-9/10', '789']);
  assert.deepEqual(await get('bytes=-2'), [206, 'bytes 8-9/10', '89']);
  assert.deepEqual(await get('bytes=20-'), [416, 'bytes */10', '']);
});
