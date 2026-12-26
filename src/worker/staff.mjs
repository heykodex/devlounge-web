/** staff.devlounge.cc: Discord login, live role checks, and the welcome page. Nothing else. */
import { randomId, sha256, fromOwnSite } from './util.mjs';
import { cookies, cookie, redirect, upsertUser } from './auth.mjs';
import { esc, avatarUrl } from './web.mjs';
import { resolveStaff, hasAccessRoles, joinNatural } from './staff-identity.mjs';
import { principalFrom } from './staff-permissions.mjs';
import { dashboard, knownPath } from './staff-app.mjs';
import { teamsOf } from './staff-data.mjs';

export const STAFF_COOKIE = '__Host-staff_session';
const STATE_COOKIE = '__Host-staff_state';
const IDLE_TTL = 30 * 86400;      // a session survives 30 days without a visit
const ABSOLUTE_TTL = 90 * 86400;  // and never more than 90 days in total
const DAY = 86400;

/** The only static files served on the staff host. */
export const STATIC = new Set(['/staff.css', '/staff-app.css', '/staff.js', '/chat.js', '/room.js', '/picker.js', '/emoji.js', '/push.js', '/staff-sw.js', '/staff.webmanifest', '/assets/logo.webp', '/assets/logo.png', '/assets/favicon.png', '/assets/apple-touch-icon.png', '/assets/font.woff2']);

export function staffOrigin(env) {
  try {
    if (env.STAFF_URL) return new URL(env.STAFF_URL).origin;
    const site = new URL(env.SITE_URL);
    return `${site.protocol}//staff.${site.host}`;
  } catch { return null; }
}

const HEADERS = {
  'content-security-policy': "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data: https://cdn.discordapp.com; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-robots-tag': 'noindex, nofollow, noarchive',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000',
};

const RIBBON = `<svg class="ribbon" viewBox="0 0 640 420" aria-hidden="true" focusable="false"><defs><linearGradient id="g" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#0b5ed7"/><stop offset="1" stop-color="#62c4ff"/></linearGradient></defs><path d="M640 40C470 90 450 230 380 330S210 420 120 440" fill="none" stroke="url(#g)" stroke-width="46"/><path d="M640 150C560 190 540 290 500 440" fill="none" stroke="#0b5ed7" stroke-width="18" opacity=".7"/></svg>`;

function html(title, body, { status = 200, bar = '', setCookies = [] } = {}) {
  const headers = new Headers({ ...HEADERS, 'content-type': 'text/html; charset=utf-8' });
  setCookies.forEach(c => headers.append('set-cookie', c));
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#080A0E"><meta name="robots" content="noindex, nofollow">
<title>${esc(title)} | DevLounge Staff</title><link rel="icon" href="/assets/favicon.png" type="image/png"><link rel="manifest" href="/staff.webmanifest"><link rel="apple-touch-icon" href="/assets/apple-touch-icon.png"><link rel="stylesheet" href="/staff.css"></head>
<body><div class="stage">${RIBBON}${bar}<main class="center">${body}</main></div></body></html>`, { status, headers });
}

const clear = name => cookie(name, '', 0);
const logo = (w, h) => `<img src="/assets/logo.webp" width="${w}" height="${h}" alt="">`;

const loginPage = (message, { status = 200, setCookies = [] } = {}) => html('Login', `<div>
  <img class="hero-logo rise" src="/assets/logo.webp" width="96" height="83" alt="DevLounge">
  <h1 class="rise d1">Staff portal</h1>
  <p class="lede rise d2">Log in with your Discord account to continue.</p>
  ${message ? `<p class="notice rise d2" role="alert">${esc(message)}</p>` : ''}
  <a class="btn rise d3" href="/auth/discord">Login with Discord</a></div>`, { status, setCookies });

const noAccessPage = setCookies => html('No access', `<div>
  <h1 class="rise">You don’t have access.</h1>
  <p class="lede rise d1">This portal is exclusively available to DevLounge staff members.</p>
  <a class="btn rise d2" href="__SITE__">Back to DevLounge</a></div>`, { status: 403, setCookies });

const retryPage = (setCookies = []) => html('Try again', `<div>
  <h1 class="rise">We couldn’t check your access.</h1>
  <p class="lede rise d1">Discord isn’t responding right now. Nothing has changed on your account. Please try again.</p>
  <a class="btn rise d2" href="/">Try again</a></div>`, { status: 503, setCookies });

const notFoundPage = () => html('Not found', `<div><h1 class="rise">Nothing here.</h1><a class="btn rise d1" href="/">Go to the staff portal</a></div>`, { status: 404 });

const json = (body, status = 200) => Response.json(body, { status, headers: HEADERS });

/**
 * Who is this, right now? Rank and titles are never read from storage: the session only says
 * which Discord account to look up, and the roles come live from Discord on every call.
 */
async function authorize(ctx, request) {
  const token = cookies(request)[STAFF_COOKIE];
  if (!/^[a-f0-9]{64}$/.test(token ?? '')) return { state: 'anonymous' };
  const now = ctx.now(), hash = await sha256(token);
  const session = await ctx.db.one(
    `SELECT s.csrf_token, s.created_at, s.expires_at, u.discord_id, u.username, u.avatar FROM staff_sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=? AND s.expires_at>? AND s.created_at>?`, [hash, now, now - ABSOLUTE_TTL]);
  if (!session) return { state: 'anonymous', setCookies: [clear(STAFF_COOKIE)] };

  let member;
  try { member = await ctx.discord.getMember(ctx.config.guildId, session.discord_id); }
  catch (e) {
    // Never fall back to old information. The session stays, access waits for Discord.
    console.error('staff role check failed', e.message);
    return { state: 'unavailable' };
  }
  const teams = member ? await teamsOf(ctx, session.discord_id, member.roles) : [];
  const identity = member && resolveStaff(member.roles ?? [], ctx.staff, teams);
  if (!identity?.authorized) {
    await ctx.db.exec('DELETE FROM staff_sessions WHERE user_id=(SELECT id FROM users WHERE discord_id=?)', [session.discord_id]);
    return { state: 'denied', setCookies: [clear(STAFF_COOKIE)] };
  }

  const setCookies = [];
  const remaining = Math.min(IDLE_TTL, session.created_at + ABSOLUTE_TTL - now);
  if (session.expires_at < now + remaining - DAY) { // keep a regular visitor logged in, at most once a day
    await ctx.db.exec('UPDATE staff_sessions SET expires_at=?, last_verified_at=? WHERE token_hash=?', [now + remaining, now, hash]);
    setCookies.push(cookie(STAFF_COOKIE, token, remaining));
  }
  const user = member.user ?? {};
  const id = user.id ?? session.discord_id;
  const view = { name: user.global_name || user.username || session.username, avatar: avatarUrl(id, 'avatar' in user ? user.avatar : session.avatar) };
  return {
    state: 'ok', csrf: session.csrf_token, titles: identity.titles, setCookies, view,
    titleLine: identity.titles.length ? joinNatural(identity.titles.map(t => t.label)) : 'DevLounge staff',
    principal: principalFrom(identity, { id, ...view, roles: member.roles ?? [] }, { managementIds: ctx.config.managementUserIds }),
  };
}

async function start(ctx) {
  const state = randomId(32);
  await ctx.db.exec('INSERT INTO oauth_states (state_hash, return_to, expires_at, audience) VALUES (?,?,?,?)', [await sha256(state), '/', ctx.now() + 600, 'staff']);
  const authorize = new URL('https://discord.com/oauth2/authorize');
  authorize.search = new URLSearchParams({ client_id: ctx.config.appId, response_type: 'code', scope: 'identify', state, redirect_uri: `${ctx.config.staffUrl}/auth/callback` });
  return redirect(authorize.href, [cookie(STATE_COOKIE, state, 600)]);
}

async function callback(ctx, request, url) {
  if (!hasAccessRoles(ctx.staff)) {
    console.error('Staff portal: no role IDs are configured in config/staff-roles.ts');
    return html('Not set up', '<div><h1 class="rise">The staff portal isn’t set up yet.</h1></div>', { status: 503 });
  }
  const state = url.searchParams.get('state'), code = url.searchParams.get('code');
  const fail = message => loginPage(message, { status: 400, setCookies: [clear(STATE_COOKIE)] });
  if (url.searchParams.get('error')) return fail('Login was cancelled.');
  if (!state || !code || state !== cookies(request)[STATE_COOKIE]) return fail('That login link doesn’t match this browser. Please try again.');
  // Single use, and only for the staff portal: the row is deleted as it is read.
  const saved = await ctx.db.one("DELETE FROM oauth_states WHERE state_hash=? AND audience='staff' AND expires_at>? RETURNING state_hash", [await sha256(state), ctx.now()]);
  if (!saved) return fail('That login attempt expired. Please try again.');

  let me, member;
  try {
    const tokenRes = await ctx.fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: ctx.config.appId, client_secret: ctx.config.clientSecret, grant_type: 'authorization_code', code, redirect_uri: `${ctx.config.staffUrl}/auth/callback` }),
    });
    if (!tokenRes.ok) return fail('Discord didn’t accept the login. Please try again.');
    const { access_token: accessToken } = await tokenRes.json();
    const meRes = await ctx.fetch('https://discord.com/api/v10/users/@me', { headers: { authorization: `Bearer ${accessToken}` } });
    if (!meRes.ok) return retryPage([clear(STATE_COOKIE)]);
    me = await meRes.json();
    // The token has done its one job. It is never stored, and we ask Discord to cancel it.
    await ctx.fetch('https://discord.com/api/v10/oauth2/token/revoke', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: ctx.config.appId, client_secret: ctx.config.clientSecret, token: accessToken, token_type_hint: 'access_token' }),
    }).catch(() => {});
    if (!/^\d{5,25}$/.test(me.id ?? '')) return fail('Discord returned an unexpected account.');
    member = await ctx.discord.getMember(ctx.config.guildId, me.id);
  } catch (e) {
    console.error('staff login failed', e.message);
    return retryPage([clear(STATE_COOKIE)]);
  }

  const identity = member && resolveStaff(member.roles ?? [], ctx.staff);
  if (!identity?.authorized) {
    await ctx.db.exec('DELETE FROM staff_sessions WHERE user_id=(SELECT id FROM users WHERE discord_id=?)', [me.id]);
    return noAccessPage([clear(STATE_COOKIE), clear(STAFF_COOKIE)]); // nothing is stored about people without access
  }

  const now = ctx.now(), token = randomId(32), old = cookies(request)[STAFF_COOKIE];
  await ctx.db.batch([
    ...upsertUser({ id: me.id, username: me.username, avatar: me.avatar }, now),
    ['DELETE FROM staff_sessions WHERE token_hash=?', [/^[a-f0-9]{64}$/.test(old ?? '') ? await sha256(old) : '']],
    ['INSERT INTO staff_sessions (token_hash, user_id, csrf_token, created_at, expires_at, last_verified_at) SELECT ?, id, ?, ?, ?, ? FROM users WHERE discord_id=?',
      [await sha256(token), randomId(), now, now + IDLE_TTL, now, me.id]],
  ]);
  return redirect('/', [cookie(STAFF_COOKIE, token, IDLE_TTL), clear(STATE_COOKIE)]);
}

async function logout(ctx, request) {
  if (!fromOwnSite(request, ctx.config.staffUrl)) return new Response('Forbidden', { status: 403, headers: HEADERS });
  const token = cookies(request)[STAFF_COOKIE];
  if (/^[a-f0-9]{64}$/.test(token ?? '')) {
    const hash = await sha256(token);
    const session = await ctx.db.one('SELECT csrf_token FROM staff_sessions WHERE token_hash=?', [hash]);
    const form = await request.formData().catch(() => null);
    if (session && form?.get('csrf') !== session.csrf_token) return new Response('Forbidden', { status: 403, headers: HEADERS });
    await ctx.db.exec('DELETE FROM staff_sessions WHERE token_hash=?', [hash]);
  }
  return redirect('/', [clear(STAFF_COOKIE)]);
}

export async function handleStaff(ctx, request, url) {
  const path = url.pathname.replace(/(.)\/$/, '$1');
  const get = request.method === 'GET' || request.method === 'HEAD';
  const site = ctx.config.siteUrl;
  const withSite = res => (res.headers.get('content-type')?.startsWith('text/html')
    ? res.text().then(t => new Response(t.replaceAll('__SITE__', esc(site)), res)) : res);

  if (path === '/auth/logout' && request.method === 'POST') return logout(ctx, request);
  if (path === '/auth/discord' && get) return start(ctx);
  if (path === '/auth/callback' && get) return withSite(await callback(ctx, request, url));
  if (!get && request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: HEADERS });

  const who = await authorize(ctx, request);
  const setCookies = who.setCookies ?? [];
  if (path === '/api/me' && get) {
    const res = who.state === 'ok'
      ? json({ name: who.view.name, avatar: who.view.avatar, titles: who.titles.map(t => t.label), summary: joinNatural(who.titles.map(t => t.label)) })
      : json({ error: { anonymous: 'Log in first.', denied: 'No access.', unavailable: 'Discord is unavailable. Try again.' }[who.state] }, { anonymous: 401, denied: 403, unavailable: 503 }[who.state]);
    setCookies.forEach(c => res.headers.append('set-cookie', c));
    return res;
  }
  if (who.state === 'ok') return dashboard(ctx, request, url, who);
  if (!get) { // a form or request from someone who is no longer logged in
    const res = new Response(who.state === 'unavailable' ? 'Discord is unavailable. Try again.' : 'Log in again.', { status: who.state === 'unavailable' ? 503 : 401, headers: HEADERS });
    setCookies.forEach(c => res.headers.append('set-cookie', c));
    return res;
  }
  if (path !== '/' && !knownPath(path)) return notFoundPage(); // a link into the dashboard asks you to log in first
  if (who.state === 'unavailable') return retryPage();
  if (who.state === 'denied') return withSite(noAccessPage(setCookies));
  return loginPage(null, { setCookies });
}
