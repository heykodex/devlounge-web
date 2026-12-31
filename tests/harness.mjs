// A real libSQL database and the real app, with Discord simulated at the HTTP boundary.
import { createClient } from '@libsql/client';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createApp } from '../src/worker/app.mjs';

const root = new URL('..', import.meta.url).pathname;
export const GUILD = '900000000000000001', APP = '900000000000000002', SITE = 'https://devlounge.cc';
export const USERS = {
  owner: ['100000000000000001', 'owner'], boss: ['100000000000000002', 'boss'], mod: ['100000000000000003', 'mira'],
  senior: ['100000000000000004', 'sam'], troll: ['100000000000000005', 'troll'], other: ['100000000000000006', 'other'],
};
export const ROLES = { mod: '800000000000000001', senior: '800000000000000002' };
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export const STAFF = 'https://staff.devlounge.cc';

export async function setup({ staffConfig, marketplaceConfig, env: extraEnv = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lounge-'));
  execFileSync('node', ['scripts/build.mjs'], { cwd: root, env: { ...process.env, OUT_DIR: join(dir, 'dist') }, stdio: 'ignore' });
  const url = `file:${join(dir, 'db.sqlite')}`;
  const client = createClient({ url });
  for (const file of readdirSync(join(root, 'migrations')).sort()) await client.executeMultiple(readFileSync(join(root, 'migrations', file), 'utf8'));

  const discord = {
    counts: { approximate_presence_count: 109, approximate_member_count: 1112 }, pushes: [], pushStatus: 201, roles: [], emojis: [{ id: '900000000000000001', name: 'lounge' }, { id: '900000000000000002', name: 'party_cat', animated: true }], klipy: () => ({}),
    bloxlink: [], links: new Map(), roblox: new Map(), // Discord ID to Roblox ID, and Roblox profiles
    bloxlinkReply: id => (discord.links.has(id) ? Response.json({ robloxID: discord.links.get(id), resolved: {} }) : Response.json({ error: 'User not found' }, { status: 404 })),
    calls: [], dms: [], replies: [], channel: [], posts: [], closedDms: new Set(), failures: new Map(), oauthUser: null,
    members: new Map(Object.entries({ owner: [], boss: [], mod: [ROLES.mod], senior: [ROLES.senior], troll: [], other: [] }).map(([k, roles]) => [USERS[k][0], roles])),
    timeouts: new Map(), bans: new Set(), files: new Map(), profiles: new Map(), botCalls: [], botReply: () => Response.json({ ok: true, modlogId: 'a'.repeat(32), dm: true }),
    did: (method, pattern) => discord.calls.filter(c => c.method === method && pattern.test(c.path)),
  };
  const reply = (body, status = 200) => status === 204 ? new Response(null, { status }) : Response.json(body, { status });

  async function fetcher(input, init = {}) {
    const target = new URL(input), method = init.method ?? 'GET';
    if (target.hostname === 'bot.test') { // the DevLounge bot's staff API, as the dashboard sees it
      const body = String(init.body ?? ''), headers = init.headers ?? {};
      const call = { path: target.pathname, body: JSON.parse(body), timestamp: headers['x-staff-timestamp'], signature: headers['x-staff-signature'], raw: body };
      discord.botCalls.push(call);
      return discord.botReply(call);
    }
    if (target.hostname === 'api.blox.link') {
      discord.bloxlink.push({ path: target.pathname, key: init.headers?.authorization });
      return discord.bloxlinkReply(target.pathname.split('/').pop());
    }
    if (target.hostname === 'users.roblox.com') { const id = target.pathname.split('/').pop(), u = discord.roblox.get(id); return u ? Response.json({ id: Number(id), ...u }) : new Response('{}', { status: 500 }); }
    if (target.hostname === 'api.klipy.com') return Response.json(discord.klipy(target));
    if (target.hostname === 'tenor.com') return new Response(null, { status: 302, headers: { location: target.pathname.includes('bad') ? 'https://evil.test/x.gif' : 'https://media1.tenor.com/m/abc/cat.gif' } });
    if (target.hostname === 'fcm.googleapis.com') { discord.pushes.push({ url: target.href, headers: init.headers, body: init.body }); return new Response(null, { status: discord.pushStatus }); }
    if (target.hostname === 'cdn.discordapp.com') {
      const file = discord.files.get(target.pathname);
      return file ? new Response(file) : new Response('gone', { status: 404 });
    }
    const path = target.pathname.replace('/api/v10', '');
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    discord.calls.push({ method, path, body });
    for (const [key, failure] of discord.failures) if (`${method} ${path}`.startsWith(key)) return reply({ code: failure.code, message: 'nope', retry_after: failure.retry }, failure.status);
    let m;
    if ((m = path.match(/^\/guilds\/\d+\/members\/(\d+)\/roles\/(\d+)$/)) && method === 'PUT') { const roles = discord.members.get(m[1]); if (roles && !roles.includes(m[2])) roles.push(m[2]); return reply({}, 204); }
    if (path === '/oauth2/token/revoke') return reply({});
    if (path === '/oauth2/token') return reply({ access_token: 'at' });
    if (path === '/users/@me') return reply(discord.oauthUser);
    if ((m = path.match(/^\/users\/(\d{5,25})$/))) { // a user who may not be in the server
      const profile = discord.profiles.get(m[1]);
      return profile ? reply({ id: m[1], ...profile }) : reply({ code: 10013 }, 404);
    }
    if ((m = path.match(/^\/guilds\/\d+\/members\/(\d+)$/))) {
      if (!discord.members.has(m[1])) return reply({ code: 10007 }, 404);
      if (method === 'PATCH') discord.timeouts.set(m[1], body.communication_disabled_until);
      const profile = discord.profiles.get(m[1]) ?? { username: `user${m[1].slice(-4)}`, global_name: null, avatar: null };
      return reply({ roles: discord.members.get(m[1]), user: { id: m[1], ...profile } });
    }
    if (/^\/guilds\/\d+$/.test(path)) return reply({ owner_id: USERS.owner[0], roles: discord.roles, emojis: discord.emojis, ...(target.searchParams.get('with_counts') === 'true' && discord.counts) });
    if ((m = path.match(/^\/guilds\/\d+\/bans\/(\d+)$/))) {
      if (method === 'PUT') { discord.bans.add(m[1]); discord.members.delete(m[1]); } else discord.bans.delete(m[1]);
      return reply(null, 204);
    }
    if (path === '/users/@me/channels') return reply({ id: `dm-${body.recipient_id}` });
    if ((m = path.match(/^\/channels\/dm-(\d+)\/messages$/))) {
      if (discord.closedDms.has(m[1])) return reply({ code: 50007 }, 403);
      discord.dms.push({ to: m[1], ...body });
      return reply({ id: '1' });
    }
    if (path.startsWith('/channels/')) {
      discord.channel.push(body);
      const edit = path.match(/^\/channels\/(\d+)\/messages\/(\d+)$/);
      if (edit) { discord.posts.push({ channel: edit[1], id: edit[2], method, body }); return reply({ id: edit[2] }); }
      const id = String(1000 + discord.posts.length);
      discord.posts.push({ channel: path.split('/')[2], id, method, body, ...(path.endsWith('/threads') && { thread: true }) });
      return reply({ id });
    }
    if (path.startsWith('/webhooks/')) { discord.replies.push(body); return reply({}); }
    throw new Error(`Unhandled Discord call: ${method} ${path}`);
  }

  let clock = Math.floor(Date.now() / 1000);
  const env = {
    DISCORD_APP_ID: APP, DISCORD_BOT_TOKEN: 'bot-secret', DISCORD_CLIENT_SECRET: 'oauth-secret', DISCORD_GUILD_ID: GUILD,
    TURSO_DATABASE_URL: url, SITE_URL: SITE, STAFF_URL: STAFF, MANAGEMENT_USER_IDS: USERS.boss[0],
    ASSETS: { fetch: async req => new Response(readFileSync(join(dir, 'dist', new URL(req.url).pathname === '/app-shell' ? 'app-shell.html' : 'index.html'))) },
    ...extraEnv,
  };
  const app = createApp({ createClient: () => client, fetcher, now: () => clock, sleep: async () => {}, ...(staffConfig && { staffConfig }), ...(marketplaceConfig && { marketplaceConfig }) });
  const pending = [];
  const execution = { waitUntil: p => pending.push(p) };
  const settle = async () => { while (pending.length) await pending.shift(); };

  await client.batch([
    { sql: "INSERT INTO staff_permissions VALUES ('role',?,'moderator','test',0)", args: [ROLES.mod] },
    { sql: "INSERT INTO staff_permissions VALUES ('role',?,'senior','test',0)", args: [ROLES.senior] },
  ], 'write');

  const user = key => ({ id: USERS[key][0], username: USERS[key][1], avatar: null });

  const request = async (path, { cookie, network, ...init } = {}) => {
    const req = new Request(path.startsWith('http') ? path : SITE + path, { ...init, headers: { ...init.headers, ...(cookie && { cookie }) } });
    if (network) Object.defineProperty(req, 'cf', { value: { asOrganization: network } });
    const res = await app.fetch(req, env, execution);
    await settle();
    return res;
  };
  const cookiePairs = res => res.headers.getSetCookie().map(c => c.split(';')[0]);

  async function signIn(key, { cookie, ip, network } = {}) {
    discord.oauthUser = user(key);
    const start = await request('/auth/discord', { cookie });
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const jar = [...cookiePairs(start), cookie].filter(Boolean).join('; ');
    const done = await request(`/auth/callback?code=abc&state=${state}`, { cookie: jar, network, headers: ip ? { 'cf-connecting-ip': ip } : {} });
    return { res: done, state, jar, cookie: cookiePairs(done).filter(c => !c.endsWith('=')).join('; ') };
  }

  /** Writes a moderation record the way the DevLounge bot would, with optional evidence, notes and edits. */
  let seq = 0;
  async function seed({ action = 'warn', target = 'troll', moderator = 'mod', reason = 'Spamming invite links', status = 'active', duration = null, issuedAt = clock, evidence = ['link'], note, edits = [], removed = [] } = {}) {
    const id = (++seq).toString(16).padStart(32, 'a'), when = issuedAt;
    const stmts = [{ sql: `INSERT INTO moderation_records (id, guild_id, action, target_discord_id, target_username, moderator_discord_id, moderator_username, moderator_rank,
        reason, duration_seconds, issued_at, expires_at, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      args: [id, GUILD, action, USERS[target][0], USERS[target][1], USERS[moderator][0], USERS[moderator][1], 1, reason, duration, when, duration == null ? null : when + duration, status, when, when] }];
    const ids = [];
    [...evidence, ...removed].forEach((kind, i) => {
      const eid = `${id.slice(4)}d${String(i).padStart(3, '0')}`; ids.push(eid);
      const gone = i >= evidence.length;
      stmts.push(kind === 'image'
        ? { sql: 'INSERT INTO moderation_evidence (id, record_id, kind, filename, mime_type, size_bytes, data, uploaded_by, created_at, removed_at) VALUES (?,?,?,?,?,?,?,?,?,?)', args: [eid, id, 'image', 'proof.png', 'image/png', PNG.length, PNG, USERS[moderator][0], when, gone ? when : null] }
        : { sql: 'INSERT INTO moderation_evidence (id, record_id, kind, url, uploaded_by, created_at, removed_at) VALUES (?,?,?,?,?,?,?)', args: [eid, id, 'link', 'https://example.com/proof', USERS[moderator][0], when, gone ? when : null] });
    });
    if (note) stmts.push({ sql: 'INSERT INTO moderation_notes (id, guild_id, target_discord_id, record_id, author_discord_id, author_username, body, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', args: [`b${id.slice(1)}`, GUILD, USERS[target][0], id, USERS[moderator][0], USERS[moderator][1], note, when, when] });
    edits.forEach((e, i) => stmts.push({ sql: 'INSERT INTO moderation_edits (id, record_id, editor_discord_id, editor_username, changes, edit_reason, created_at) VALUES (?,?,?,?,?,?,?)', args: [`c${id.slice(1, 31)}${i}`, id, USERS.senior[0], USERS.senior[1], JSON.stringify(e.changes), e.reason ?? null, when + 60] }));
    await client.batch(stmts, 'write');
    return { id, evidence: ids };
  }

  return {
    app, env, discord, client, request, signIn, seed, execution, settle,
    advance: seconds => { clock += seconds; }, now: () => clock,
    query: async (sql, args = []) => (await client.execute({ sql, args })).rows,
    cron: async () => { await app.scheduled({}, env, execution); await settle(); },
  };
}

export const text = reply => JSON.stringify(reply);
export const modlogId = reply => text(reply).match(/modlogs\/([a-f0-9]{32})/)?.[1];
