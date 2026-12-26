/** Verification: alt detection, the Early Member welcome and badge, inventory, connections and the admin logs. */
import { randomId, fromOwnSite } from './util.mjs';
import { currentSession, cookies } from './auth.mjs';
import { page, message, esc, stamp, SECURITY_HEADERS, notFound } from './web.mjs';
import { resolveStaff } from './staff-identity.mjs';
import { principalFrom, isAdmin } from './staff-permissions.mjs';

/** Everything a member can hold. Old spin prizes stay listed so past winners still see what they won. */
export const ITEMS = {
  'early-member': 'Early Member badge',
  'brik-500': 'BrikAI 500 Credits Coupon', 'vigimod-5d': 'VigiMod 5 Days Pro Trial', 'brik-1500': 'BrikAI 1500 Credits Coupon', 'robux-50': '50 Robux', 'robux-200': '200 Robux',
};
export const EARLY = 'early-member';
export const prizeName = key => ITEMS[key] ?? 'Item';
export const EARLY_LIMIT = 100;

/**
 * Called on every sign-in with the address Cloudflare saw.
 * The first account seen on an address is the real one and keeps it. A different account arriving
 * from that address becomes its alt, and the alt's own address is never stored.
 */
export async function recordLogin(ctx, discordId, ip, now) {
  if (!ip) return { alt: false };
  const known = await ctx.db.one('SELECT main_discord_id FROM alt_links WHERE alt_discord_id=?', [discordId]);
  if (known) return { alt: true };
  const owner = await ctx.db.one('SELECT discord_id FROM member_ips WHERE ip=? AND discord_id<>?', [ip, discordId]);
  if (owner) {
    await ctx.db.batch([
      ['INSERT OR IGNORE INTO alt_links (alt_discord_id, main_discord_id, detected_at) VALUES (?,?,?)', [discordId, owner.discord_id, now]],
      ['DELETE FROM member_ips WHERE discord_id=?', [discordId]],
      ['INSERT INTO admin_logs (kind, discord_id, other_discord_id, detail, created_at) VALUES (?,?,?,?,?)', ['alt-detected', discordId, owner.discord_id, 'Signed in from the same address as the main account. Its address was not kept.', now]],
    ]);
    return { alt: true };
  }
  const had = await ctx.db.one('SELECT ip FROM member_ips WHERE discord_id=?', [discordId]);
  await ctx.db.batch([
    ['INSERT INTO member_ips (discord_id, ip, first_seen_at, last_seen_at) VALUES (?,?,?,?) ON CONFLICT (discord_id) DO UPDATE SET ip=excluded.ip, last_seen_at=excluded.last_seen_at', [discordId, ip, now, now]],
    ...(had ? (had.ip === ip ? [] : [['INSERT INTO admin_logs (kind, discord_id, detail, created_at) VALUES (?,?,?,?)', ['ip-changed', discordId, 'Address updated on sign-in.', now]]])
      : [['INSERT INTO admin_logs (kind, discord_id, detail, created_at) VALUES (?,?,?,?)', ['ip-saved', discordId, 'First sign-in. Address saved for the main account.', now]]]),
  ]);
  return { alt: false };
}

/** The first 100 real accounts are Early Members: a numbered slot and the badge in their inventory. Losing a race for the last slots simply means no slot. */
export async function grantEarlyMember(ctx, discordId, now) {
  await ctx.db.batch([
    [`INSERT OR IGNORE INTO spin_slots (discord_id, slot, granted_at)
      SELECT ?, (SELECT COALESCE(MAX(slot),0)+1 FROM spin_slots), ? WHERE (SELECT COUNT(*) FROM spin_slots) < ?`, [discordId, now, EARLY_LIMIT]],
    [`INSERT INTO inventory (id, discord_id, prize, created_at)
      SELECT ?, discord_id, ?, ? FROM spin_slots WHERE discord_id=? AND NOT EXISTS (SELECT 1 FROM inventory WHERE discord_id=? AND prize=?)`, [randomId(), EARLY, now, discordId, discordId, EARLY]],
  ]);
}
const notAlt = 'NOT EXISTS (SELECT 1 FROM alt_links WHERE alt_discord_id=spin_slots.discord_id)';
/** The member's Early Member slot (spun_at holds when they first saw the welcome). Alts never count. */
const earlySlot = (ctx, discordId) => ctx.db.one(`SELECT slot, spun_at FROM spin_slots WHERE discord_id=? AND ${notAlt}`, [discordId]);
export const pendingWelcome = async (ctx, discordId) => { const r = await earlySlot(ctx, discordId); return r && r.spun_at == null ? r : null; };

const needLogin = path => new Response(null, { status: 303, headers: { location: `/signup?return=${encodeURIComponent(path)}`, 'cache-control': 'no-store' } });
export async function connectionsPage(ctx, request) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin('/connections');
  return page(ctx, 'Connections', `<div class="center panel-msg wide">
    <h1>You’re verified</h1><p>Your Discord account is signed in to DevLounge. Next you’ll be able to link your Roblox account here.</p>
    <div class="connect-card"><div><h2>Roblox</h2><p>Link your Roblox account to your Discord account.</p></div>
    <button class="btn btn-ghost" type="button" disabled>Coming soon</button></div>
    <p class="fine">Roblox linking is still being built. It isn’t available yet and there’s no date for it.</p>
    <p><a href="/inventory">Your inventory</a></p></div>`, { session: s });
}

/** The Early Member welcome: shown right after verifying, and any time later from the inventory. */
export async function welcomePage(ctx, request) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin('/welcome');
  const slot = await earlySlot(ctx, s.discord_id);
  if (!slot) return new Response(null, { status: 303, headers: { location: '/connections', 'cache-control': 'no-store' } });
  if (slot.spun_at == null) await ctx.db.exec('UPDATE spin_slots SET spun_at=? WHERE discord_id=? AND spun_at IS NULL', [ctx.now(), s.discord_id]);
  const badge = await ctx.db.one('SELECT id FROM inventory WHERE discord_id=? AND prize=?', [s.discord_id, EARLY]);
  return page(ctx, 'Welcome, Early Member', `<div class="welcome" role="status">
    <div class="w-glow" aria-hidden="true"></div>
    <div class="w-sparks" aria-hidden="true">${'<i></i>'.repeat(14)}</div>
    <div class="w-medal" aria-hidden="true"><span class="w-ring r1"></span><span class="w-ring r2"></span><span class="w-ring r3"></span>
      <span class="w-core"><b>${Number(slot.slot)}</b><small>of 100</small></span></div>
    <h1 class="w-title">Welcome, ${esc(s.username)}</h1>
    <p class="w-line">You’re one of the first 100 members of DevLounge.</p>
    <p class="w-line w-badge">The <b>Early Member</b> badge is now in your inventory.</p>
    <p class="w-fine">In the future, you can use this badge for exclusive items.</p>
    <p class="w-actions"><a class="btn" href="${badge ? `/inventory/${esc(badge.id)}` : '/inventory'}">See your badge</a> <a class="btn btn-ghost" href="/connections">Continue</a></p></div>`, { session: s });
}

export async function inventoryPage(ctx, request) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin('/inventory');
  const items = await ctx.db.all(`SELECT id, prize, created_at FROM inventory WHERE discord_id=? AND (prize<>'early-member' OR EXISTS (SELECT 1 FROM spin_slots WHERE discord_id=? AND ${notAlt})) ORDER BY created_at DESC, id`, [s.discord_id, s.discord_id]);
  const list = items.length
    ? `<ul class="items">${items.map(i => `<li><a href="/inventory/${i.id}"><b>${esc(prizeName(i.prize))}</b><small>${i.prize === EARLY ? 'Earned' : 'Won'} ${esc(stamp(i.created_at))}</small></a></li>`).join('')}</ul>`
    : '<p class="muted">Nothing here yet.</p>';
  return page(ctx, 'Inventory', `<div class="center panel-msg wide"><h1>Your inventory</h1>${list}</div>`, { session: s });
}

export async function itemPage(ctx, request, id) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin(`/inventory/${id}`);
  const item = await ctx.db.one('SELECT id, prize, created_at FROM inventory WHERE id=? AND discord_id=?', [id, s.discord_id]);
  if (!item) return notFound(ctx);
  if (item.prize === EARLY) {
    const slot = await earlySlot(ctx, s.discord_id);
    if (!slot) return notFound(ctx); // a flagged alt doesn't keep it
    return page(ctx, prizeName(item.prize), `<div class="center panel-msg"><h1>Early Member</h1><p class="prize">Member ${Number(slot.slot)} of 100</p>
      <p>Earned ${esc(stamp(item.created_at))}.</p><p>In the future, you can use this badge for exclusive items.</p><p><a href="/inventory">Back to inventory</a></p></div>`, { session: s });
  }
  const owner = ctx.config.ownerDiscordId;
  const contact = owner ? `<a class="btn" href="https://discord.com/users/${owner}" rel="noopener">Contact Kodex on Discord</a>` : '<p><b>Contact Kodex on Discord</b></p>';
  return page(ctx, prizeName(item.prize), `<div class="center panel-msg"><h1>${esc(prizeName(item.prize))}</h1>
    <p>Won ${esc(stamp(item.created_at))}.</p><p>Contact Kodex on Discord to get this prize. Tell him your prize code:</p>
    <p class="prize"><code>${item.id.slice(0, 8)}</code></p>${contact}<p><a href="/inventory">Back to inventory</a></p></div>`, { session: s });
}

/** Plain HTML on purpose. Administrators only, checked against Discord on every request. */
export async function adminLogs(ctx, request) {
  const plain = (status, body) => new Response(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Admin logs</title>${body}`,
    { status, headers: { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8' } });
  const s = await currentSession(ctx, request);
  if (!s) return needLogin('/adminlogs');
  let member;
  try { member = await ctx.discord.getMember(ctx.config.guildId, s.discord_id); } catch { return plain(503, '<p>Discord isn’t answering. Try again.</p>'); }
  const identity = member && resolveStaff(member.roles ?? [], ctx.staff);
  const p = identity?.authorized && principalFrom(identity, { id: s.discord_id, name: s.username }, {});
  if (!p || !(isAdmin(p) || ctx.config.managementUserIds.includes(s.discord_id))) return plain(403, '<p>Administrators only.</p>');
  const [ips, alts, logs] = await Promise.all([
    ctx.db.all('SELECT discord_id, ip, first_seen_at, last_seen_at FROM member_ips ORDER BY first_seen_at DESC LIMIT 500'),
    ctx.db.all('SELECT alt_discord_id, main_discord_id, detected_at FROM alt_links ORDER BY detected_at DESC LIMIT 500'),
    ctx.db.all('SELECT kind, discord_id, other_discord_id, detail, created_at FROM admin_logs ORDER BY id DESC LIMIT 500'),
  ]);
  const row = cells => `<tr>${cells.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`;
  const table = (head, rows) => `<table border="1" cellpadding="4"><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${rows.join('')}</table>`;
  return plain(200, `<h1>Admin logs</h1><p>Only main accounts keep an address. Alt accounts are linked to their main one and their address is deleted.</p>
    <h2>Main accounts and saved addresses (${ips.length})</h2>${table(['Discord ID', 'Address', 'First seen', 'Last seen'], ips.map(r => row([r.discord_id, r.ip, stamp(r.first_seen_at), stamp(r.last_seen_at)])))}
    <h2>Alt accounts (${alts.length})</h2>${table(['Alt', 'Main account', 'Detected'], alts.map(r => row([r.alt_discord_id, r.main_discord_id, stamp(r.detected_at)])))}
    <h2>Log</h2>${table(['When', 'Event', 'Account', 'Related', 'Detail'], logs.map(r => row([stamp(r.created_at), r.kind, r.discord_id ?? '', r.other_discord_id ?? '', r.detail ?? ''])))}`);
}

/** verify.<domain>: where the Discord button points. */
export function verifyLanding(ctx) {
  const start = `${ctx.config.siteUrl}/auth/discord?return=${encodeURIComponent('/connections')}`;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Verify | DevLounge</title>
<link rel="icon" href="/assets/favicon.png"><link rel="stylesheet" href="/styles.css"></head>
<body class="app"><main class="app-main wrap"><div class="center panel-msg"><img src="/assets/logo.webp" width="54" height="47" alt="">
<h1>Verify your account</h1><p>Sign in with Discord to confirm you’re a real member. We read your Discord ID, username and avatar, and the network address you sign in from, to spot duplicate accounts.</p>
<a class="btn btn-lg" href="${esc(start)}">Start verification</a><p class="fine">By continuing you agree to the <a href="${ctx.config.siteUrl}/terms">Terms</a> and <a href="${ctx.config.siteUrl}/privacy">Privacy Policy</a>.</p></div></main></body></html>`,
  { headers: { ...SECURITY_HEADERS, 'content-security-policy': "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'", 'content-type': 'text/html; charset=utf-8' } });
}
