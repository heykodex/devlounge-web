/**
 * Is this a new person, or someone's second account? Runs on every sign-in on the website.
 *
 * Strong signals point at another account: the same Roblox account, browser or network. One is enough to hold a new account.
 * Weak signals (a very new Discord or Roblox account, a VPN) are normal on their own, so it takes two of them.
 * "Held" means no Verified role until staff decide. An account that already passed keeps its place unless its Roblox account
 * belongs to someone else: people do visit friends and share computers.
 */
import { randomId, hex } from './util.mjs';
import { cookies, cookie } from './cookies.mjs';
import { notifyStmt } from './staff-data.mjs';
import { ticketStaff } from './tickets-data.mjs';

export const BROWSER_COOKIE = '__Host-dl_browser';
const YEAR = 365 * 86400;
export const NETWORK_DAYS = 30, BROWSER_DAYS = 365, NEW_ACCOUNT_DAYS = 14;
const RECHECK = 7 * 86400; // Bloxlink allows a limited number of lookups a day, so a known link is trusted for a week
export const STRONG = ['roblox', 'browser', 'network'];
export const SIGNALS = {
  roblox: 'Same Roblox account', browser: 'Same browser', network: 'Same network',
  'new-discord': 'Discord account is under two weeks old', 'new-roblox': 'Roblox account is under two weeks old', vpn: 'Signed in through a VPN or server network',
};
/** Networks people rent servers or VPNs on. Many people share one address there, so it says nothing about who someone is. */
const HOSTING = /\b(m247|datacamp|cdn77|nordvpn|expressvpn|mullvad|31173|proton ?(vpn|ag)?|surfshark|private internet|digital ?ocean|linode|akamai connected|vultr|choopa|constant company|ovh|hetzner|leaseweb|contabo|amazon|aws|google cloud|microsoft|oracle|cloudflare|warp|packethub|clouvider|hostinger|scaleway|tzulo|quadranet|psychz|zenlayer|tor exit)\b/i;

const parse = s => { try { return JSON.parse(s ?? '[]'); } catch { return []; } };
export const signalsOf = row => parse(row?.signals);
/** When a Discord account was made: the ID contains the time. */
export const discordCreated = id => Number((BigInt(id) >> 22n) + 1420070400000n) / 1000;

/** An address as a network. Home IPv6 addresses change all the time, but their first half stays with the household. */
export function networkOf(ip) {
  if (!ip?.includes(':')) return ip || null;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const all = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${all.slice(0, 4).map(p => p.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
async function keyed(ctx, what, value) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(ctx.config.clientSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${what}:${value}`)));
}

async function askBloxlink(ctx, discordId) {
  const res = await ctx.fetch(`https://api.blox.link/v4/public/guilds/${ctx.config.guildId}/discord-to-roblox/${discordId}`,
    { headers: { authorization: ctx.config.bloxlinkKey }, signal: AbortSignal.timeout(5000) });
  const body = await res.json().catch(() => ({}));
  if (res.ok && /^\d{1,20}$/.test(String(body.robloxID ?? ''))) return String(body.robloxID);
  if (/user not found/i.test(body.error ?? '')) return null;
  throw new Error(`Bloxlink ${res.status}: ${String(body.error ?? 'unexpected answer').slice(0, 120)}`);
}
/** Public profile: name and age. Nice to have, so a failure is only logged. */
async function robloxProfile(ctx, robloxId) {
  try {
    const res = await ctx.fetch(`https://users.roblox.com/v1/users/${robloxId}`, { signal: AbortSignal.timeout(5000) });
    const u = res.ok ? await res.json() : {}, made = Date.parse(u.created ?? '');
    return { username: typeof u.name === 'string' ? u.name.slice(0, 50) : null, created: Number.isNaN(made) ? null : Math.floor(made / 1000) };
  } catch (e) { console.error('roblox profile', e.message); return { username: null, created: null }; }
}

export const currentRoblox = (ctx, discordId) => ctx.db.one('SELECT roblox_id, username, roblox_created_at, checked_at FROM roblox_links WHERE discord_id=? AND current=1', [discordId]);

/** Asks Bloxlink which Roblox account this member uses. `failed` means we couldn't ask, which is not the same as "none". */
export async function syncRoblox(ctx, discordId, { force = false } = {}) {
  const known = await currentRoblox(ctx, discordId), now = ctx.now();
  if (!ctx.config.bloxlinkKey || (known && !force && known.checked_at > now - RECHECK)) return { link: known, failed: false };
  let id;
  try { id = await askBloxlink(ctx, discordId); } catch (e) { console.error(e.message); return { link: known, failed: true }; }
  if (!id) {
    if (known) await ctx.db.exec('UPDATE roblox_links SET current=0 WHERE discord_id=?', [discordId]);
    return { link: null, failed: false };
  }
  const { username, created } = await robloxProfile(ctx, id);
  await ctx.db.batch([
    ['UPDATE roblox_links SET current=0 WHERE discord_id=? AND roblox_id<>?', [discordId, id]],
    [`INSERT INTO roblox_links (discord_id, roblox_id, username, roblox_created_at, current, first_seen_at, checked_at) VALUES (?,?,?,?,1,?,?)
      ON CONFLICT (discord_id, roblox_id) DO UPDATE SET current=1, username=COALESCE(excluded.username, username), roblox_created_at=COALESCE(excluded.roblox_created_at, roblox_created_at), checked_at=excluded.checked_at`,
      [discordId, id, username, created, now, now]],
  ]);
  return { link: await currentRoblox(ctx, discordId), failed: false };
}

/** The browser's own random number, so the same browser is recognised. It says nothing else about the device. */
export function browserFrom(request) {
  const had = cookies(request)[BROWSER_COOKIE], id = /^[a-f0-9]{64}$/.test(had ?? '') ? had : randomId(32);
  return { id, setCookie: cookie(BROWSER_COOKIE, id, YEAR) };
}

/** Links an alt to its main account. If it had alts of its own, they belong to the main account now. */
export const linkAlt = (id, main, now) => [
  ['UPDATE alt_links SET main_discord_id=? WHERE main_discord_id=?', [main, id]],
  ['INSERT OR IGNORE INTO alt_links (alt_discord_id, main_discord_id, detected_at) VALUES (?,?,?)', [id, main, now]],
];

/**
 * Runs the checks and saves the result.
 * @returns {{ held: boolean, link: object|null, failed: boolean }}
 */
export async function checkAccount(ctx, me, request, browserId, { force = false } = {}) {
  const id = me.id, now = ctx.now(), ip = request.headers.get('cf-connecting-ip');
  const { link, failed } = await syncRoblox(ctx, id, { force });
  const [row, alt, address] = await Promise.all([
    ctx.db.one('SELECT * FROM verify_checks WHERE discord_id=?', [id]),
    ctx.db.one('SELECT main_discord_id FROM alt_links WHERE alt_discord_id=?', [id]),
    ctx.db.one('SELECT ip FROM member_ips WHERE discord_id=?', [id]),
  ]);
  const vpn = HOSTING.test(request.cf?.asOrganization ?? '');
  const network = ip && !vpn ? await keyed(ctx, 'network', networkOf(ip)) : null, browser = await keyed(ctx, 'browser', browserId);
  const cleared = new Set(parse(row?.cleared));

  // Who else has been here? Someone's alts count as that person, and my own alts don't count against me.
  const others = async (kind, sql, args) => {
    const found = await ctx.db.all(`SELECT DISTINCT COALESCE(a.main_discord_id, x.discord_id) other FROM (${sql}) x LEFT JOIN alt_links a ON a.alt_discord_id=x.discord_id
      WHERE x.discord_id<>?1 AND COALESCE(a.main_discord_id, x.discord_id)<>?1
        AND NOT EXISTS (SELECT 1 FROM verify_checks k, json_each(k.cleared) j WHERE k.discord_id=x.discord_id AND j.value=?1) ORDER BY x.at LIMIT 5`, [id, ...args]);
    return found.filter(f => !cleared.has(f.other)).map(f => ({ kind, other: f.other }));
  };
  const strong = (await Promise.all([
    link ? others('roblox', 'SELECT discord_id, first_seen_at at FROM roblox_links WHERE roblox_id=?2', [link.roblox_id]) : [],
    others('browser', 'SELECT discord_id, first_seen_at at FROM seen_browsers WHERE browser_hash=?2', [browser]),
    network ? others('network', 'SELECT discord_id, first_seen_at at FROM seen_networks WHERE network_hash=?2 AND last_seen_at>?3 UNION SELECT discord_id, first_seen_at FROM member_ips WHERE ip=?4', [network, now - NETWORK_DAYS * 86400, ip]) : [],
  ])).flat();
  const young = now - NEW_ACCOUNT_DAYS * 86400;
  const weak = [discordCreated(id) > young && 'new-discord', link?.roblox_created_at > young && 'new-roblox', vpn && 'vpn'].filter(Boolean).map(kind => ({ kind }));

  const blocked = !!alt || row?.status === 'held' || row?.status === 'denied'; // changing network doesn't undo it, only staff do
  const trusted = !blocked && !!(address || row);
  const held = blocked || strong.some(s => s.kind === 'roblox') || (!trusted && (strong.length > 0 || weak.length > 1));
  const before = blocked ? signalsOf(row) : [], same = (a, b) => a.kind === b.kind && a.other === b.other;
  const signals = held ? [...before, ...[...strong, ...weak].filter(s => !before.some(b => same(b, s)))].slice(0, 20) : strong;
  const status = held ? (row?.status === 'denied' ? 'denied' : 'held') : row?.status === 'cleared' && !strong.length ? 'cleared' : 'passed';
  const main = strong[0]?.other, log = (kind, other, detail) => ['INSERT INTO admin_logs (kind, discord_id, other_discord_id, detail, created_at) VALUES (?,?,?,?,?)', [kind, id, other ?? null, detail, now]];

  const save = [[`INSERT INTO verify_checks (discord_id, username, status, signals, created_at, updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT (discord_id) DO UPDATE SET username=excluded.username, status=excluded.status, signals=excluded.signals, updated_at=excluded.updated_at`, [id, me.username, status, JSON.stringify(signals), now, now]]];
  if (held) {
    // Nothing about where a held account signs in from is kept.
    save.push(['DELETE FROM member_ips WHERE discord_id=?', [id]], ['DELETE FROM seen_networks WHERE discord_id=?', [id]], ['DELETE FROM seen_browsers WHERE discord_id=?', [id]]);
    if (main && !alt) save.push(...linkAlt(id, main, now));
    if (!blocked) {
      save.push(log(main ? 'alt-detected' : 'verify-held', main, `${signals.map(s => SIGNALS[s.kind]).filter((s, i, all) => all.indexOf(s) === i).join(', ')}. Its address was not kept.`));
      const people = await ticketStaff(ctx, 'report').catch(() => []);
      save.push(...people.map(p => notifyStmt(p.user_id, 'verification', 'An account needs a check', `${me.username} is waiting to be verified.`, '/mod/verification', `verify:${id}:${now}:${p.user_id}`, now)));
    }
  } else {
    const seen = (table, column, hash) => [`INSERT INTO ${table} (${column}, discord_id, first_seen_at, last_seen_at) VALUES (?,?,?,?) ON CONFLICT (${column}, discord_id) DO UPDATE SET last_seen_at=excluded.last_seen_at`, [hash, id, now, now]];
    save.push(seen('seen_browsers', 'browser_hash', browser));
    if (network) save.push(seen('seen_networks', 'network_hash', network));
    if (ip && !vpn) {
      save.push(['INSERT INTO member_ips (discord_id, ip, first_seen_at, last_seen_at) VALUES (?,?,?,?) ON CONFLICT (discord_id) DO UPDATE SET ip=excluded.ip, last_seen_at=excluded.last_seen_at', [id, ip, now, now]]);
      if (!address) save.push(log('ip-saved', null, 'First sign-in. Address saved for the main account.'));
      else if (address.ip !== ip) save.push(log('ip-changed', null, 'Address updated on sign-in.'));
    }
  }
  await ctx.db.batch(save);
  return { held, link, failed };
}

/** Verified means: not held, and linked to Roblox if the server asks for that. */
export const isVerified = (ctx, { held, link }) => !held && (!!link || !ctx.config.requireRoblox);

export async function giveVerifiedRole(ctx, discordId) {
  if (!ctx.config.verifiedRoleId) return false;
  // A failure here (not in the server, missing permission) never blocks sign-in.
  return ctx.discord.addRole(ctx.config.guildId, discordId, ctx.config.verifiedRoleId, 'Verified on devlounge.cc').then(() => true, e => { console.error('verified role failed', e.message); return false; });
}
export const dropOldSightings = ctx => ctx.db.batch([
  ['DELETE FROM seen_networks WHERE last_seen_at<?', [ctx.now() - NETWORK_DAYS * 86400]],
  ['DELETE FROM seen_browsers WHERE last_seen_at<?', [ctx.now() - BROWSER_DAYS * 86400]],
]);
