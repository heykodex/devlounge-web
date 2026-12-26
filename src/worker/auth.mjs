/** "Continue with Discord": OAuth 2 code flow and server-side sessions. */
import { randomId, sha256 } from './util.mjs';
import { recordLogin, grantSpin, pendingSpin } from './verify.mjs';

export const SESSION_COOKIE = '__Host-dl_session';
const STATE_COOKIE = '__Host-dl_state';
const HINT_COOKIE = 'dl_in'; // readable by the static pages so the nav can say "My history"; grants nothing
const SESSION_TTL = 14 * 86400;

export const cookies = request => Object.fromEntries((request.headers.get('cookie') ?? '').split(/;\s*/).filter(Boolean).map(c => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
export const cookie = (name, value, maxAge, httpOnly = true) => `${name}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax; Secure${httpOnly ? '; HttpOnly' : ''}`;
export const redirect = (location, setCookies = []) => {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  setCookies.forEach(c => headers.append('set-cookie', c));
  return new Response(null, { status: 303, headers });
};
/** Only same-site paths, so login can't be used as an open redirect. */
export const safeReturn = path => (/^\/(portfolios(\/(mine|matches|PF-[A-Z0-9]{8}))?|history|connections|spin|inventory(\/[a-f0-9]{32})?|modlogs\/[a-f0-9]{32}|tickets(\/(new\/[a-z]+|TK-[A-Z0-9]{8}))?|marketplace(\/(new(\/(lfd|fh))?|mine|skill|p\/(MK)-[A-Z0-9]{8}))?)$/.test(path ?? '') ? path : '/history');

export async function currentSession(ctx, request) {
  const token = cookies(request)[SESSION_COOKIE];
  if (!/^[a-f0-9]{64}$/.test(token ?? '')) return null;
  return ctx.db.one(
    `SELECT s.csrf_token, u.id AS user_id, u.discord_id, u.username, u.avatar FROM sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=? AND s.expires_at>?`, [await sha256(token), ctx.now()]);
}

export async function startLogin(ctx, url) {
  const state = randomId(32);
  await ctx.db.exec('INSERT INTO oauth_states (state_hash, return_to, expires_at) VALUES (?,?,?)',
    [await sha256(state), safeReturn(url.searchParams.get('return')), ctx.now() + 600]);
  const authorize = new URL('https://discord.com/oauth2/authorize');
  authorize.search = new URLSearchParams({
    client_id: ctx.config.appId, response_type: 'code', scope: 'identify', state,
    redirect_uri: `${ctx.config.siteUrl}/auth/callback`,
  });
  return redirect(authorize.href, [cookie(STATE_COOKIE, state, 600)]);
}

/** One account per Discord ID, however many times someone logs in or which site they use. */
export const upsertUser = (me, now) => [
  [`INSERT INTO users (id, discord_id, username, avatar, created_at, last_login_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT (discord_id) DO UPDATE SET username=excluded.username, avatar=excluded.avatar, last_login_at=excluded.last_login_at`,
    [randomId(), me.id, me.username, me.avatar ?? null, now, now]],
  [`INSERT OR IGNORE INTO oauth_accounts (provider, provider_account_id, user_id, created_at) SELECT 'discord', ?, id, ? FROM users WHERE discord_id=?`, [me.id, now, me.id]],
];

export class AuthError extends Error {}

export async function finishLogin(ctx, request, url) {
  const state = url.searchParams.get('state'), code = url.searchParams.get('code');
  if (url.searchParams.get('error')) throw new AuthError('Sign-in was cancelled.');
  if (!state || !code || state !== cookies(request)[STATE_COOKIE]) throw new AuthError('That sign-in link doesn’t match this browser. Start again.');
  // Single use: the row is deleted as it is read.
  const saved = await ctx.db.one("DELETE FROM oauth_states WHERE state_hash=? AND audience='site' AND expires_at>? RETURNING return_to", [await sha256(state), ctx.now()]);
  if (!saved) throw new AuthError('That sign-in attempt expired. Start again.');

  const tokenRes = await ctx.fetch('https://discord.com/api/v10/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: ctx.config.appId, client_secret: ctx.config.clientSecret, grant_type: 'authorization_code', code, redirect_uri: `${ctx.config.siteUrl}/auth/callback` }),
  });
  if (!tokenRes.ok) throw new AuthError('Discord didn’t accept the sign-in. Start again.');
  const { access_token: accessToken } = await tokenRes.json();
  const meRes = await ctx.fetch('https://discord.com/api/v10/users/@me', { headers: { authorization: `Bearer ${accessToken}` } });
  if (!meRes.ok) throw new AuthError('Discord didn’t return your account. Try again.');
  const me = await meRes.json();
  if (!/^\d{5,25}$/.test(me.id ?? '')) throw new AuthError('Discord returned an unexpected account.');

  const existing = await currentSession(ctx, request);
  if (existing && existing.discord_id !== me.id) throw new AuthError('You’re signed in with a different Discord account. Sign out first.');

  const now = ctx.now();
  // Accounts are keyed by Discord ID, never by username, so one can't be attached to another person.
  await ctx.db.batch(upsertUser(me, now));
  const token = randomId(32);
  const old = cookies(request)[SESSION_COOKIE];
  await ctx.db.batch([
    ['DELETE FROM sessions WHERE token_hash=?', [old ? await sha256(old) : '']],
    ['INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) SELECT ?, id, ?, ?, ? FROM users WHERE discord_id=?',
      [await sha256(token), randomId(), now, now + SESSION_TTL, me.id]],
  ]);
  const { alt } = await recordLogin(ctx, me.id, request.headers.get('cf-connecting-ip'), now);
  if (!alt) await grantSpin(ctx, me.id, now);
  // Real accounts get the Community Verified role. A failure here (not in the server, missing permission) never blocks sign-in.
  if (!alt && ctx.config.verifiedRoleId) await ctx.discord.addRole(ctx.config.guildId, me.id, ctx.config.verifiedRoleId, 'Verified on devlounge.cc').catch(e => console.error('verified role failed', e.message));
  const spin = !alt && saved.return_to === '/connections' && await pendingSpin(ctx, me.id);
  return redirect(spin ? '/spin' : saved.return_to, [cookie(SESSION_COOKIE, token, SESSION_TTL), cookie(HINT_COOKIE, '1', SESSION_TTL, false), cookie(STATE_COOKIE, '', 0)]);
}

export async function logout(ctx, request) {
  const session = await currentSession(ctx, request);
  const form = await request.formData().catch(() => null);
  if (!session || form?.get('csrf') !== session.csrf_token) return new Response('Forbidden', { status: 403 });
  await ctx.db.exec('DELETE FROM sessions WHERE token_hash=?', [await sha256(cookies(request)[SESSION_COOKIE])]);
  return redirect('/', [cookie(SESSION_COOKIE, '', 0), cookie(HINT_COOKIE, '', 0, false)]);
}
