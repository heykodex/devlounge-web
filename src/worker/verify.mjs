/** Verification: alt detection, the launch spin, inventory, connections and the admin logs. */
import { randomId, fromOwnSite } from './util.mjs';
import { currentSession, cookies } from './auth.mjs';
import { page, message, esc, stamp, SECURITY_HEADERS, notFound } from './web.mjs';
import { resolveStaff } from './staff-identity.mjs';
import { principalFrom, isAdmin } from './staff-permissions.mjs';

/** Drawn from a fixed table; weights add up to 100. */
export const PRIZES = [
  { key: 'brik-500', weight: 50, name: 'BrikAI 500 Credits Coupon' },
  { key: 'vigimod-5d', weight: 30, name: 'VigiMod 5 Days Pro Trial' },
  { key: 'brik-1500', weight: 15, name: 'BrikAI 1500 Credits Coupon' },
  { key: 'robux-50', weight: 4, name: '50 Robux' },
  { key: 'robux-200', weight: 1, name: '200 Robux' },
];
export const prizeName = key => PRIZES.find(p => p.key === key)?.name ?? 'Prize';
export const SPIN_LIMIT = 100;

export function drawPrize(roll = () => { const b = new Uint32Array(1); do crypto.getRandomValues(b); while (b[0] >= 4294967200); return b[0] % 100; }) {
  let n = roll();
  for (const p of PRIZES) { if (n < p.weight) return p; n -= p.weight; }
  return PRIZES[0];
}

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

/** One spin for each of the first 100 real accounts. Losing a race for the last slots simply means no slot. */
export async function grantSpin(ctx, discordId, now) {
  await ctx.db.exec(
    `INSERT OR IGNORE INTO spin_slots (discord_id, slot, granted_at)
     SELECT ?, (SELECT COALESCE(MAX(slot),0)+1 FROM spin_slots), ? WHERE (SELECT COUNT(*) FROM spin_slots) < ?`, [discordId, now, SPIN_LIMIT]);
}
export const pendingSpin = (ctx, discordId) => ctx.db.one('SELECT slot FROM spin_slots WHERE discord_id=? AND spun_at IS NULL AND NOT EXISTS (SELECT 1 FROM alt_links WHERE alt_discord_id=spin_slots.discord_id)', [discordId]);

const needLogin = path => new Response(null, { status: 303, headers: { location: `/signup?return=${encodeURIComponent(path)}`, 'cache-control': 'no-store' } });
const spinBanner = pending => pending ? '<p class="notice-bar"><b>You have a spin.</b> You were one of the first 100 members. <a href="/spin">Spin now</a></p>' : '';

export async function connectionsPage(ctx, request) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin('/connections');
  return page(ctx, 'Connections', `<div class="center panel-msg wide">
    <h1>You’re verified</h1><p>Your Discord account is signed in to DevLounge. Next you’ll be able to link your Roblox account here.</p>
    ${spinBanner(await pendingSpin(ctx, s.discord_id))}
    <div class="connect-card"><div><h2>Roblox</h2><p>Link your Roblox account to your Discord account.</p></div>
    <button class="btn btn-ghost" type="button" disabled>Coming soon</button></div>
    <p class="fine">Roblox linking is still being built. It isn’t available yet and there’s no date for it.</p>
    <p><a href="/inventory">Your inventory</a></p></div>`, { session: s });
}

export async function spinPage(ctx, request, url) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin('/spin');
  const slot = await pendingSpin(ctx, s.discord_id);
  if (url.searchParams.get('won')) {
    const item = await ctx.db.one('SELECT id, prize FROM inventory WHERE id=? AND discord_id=?', [url.searchParams.get('won'), s.discord_id]);
    if (item) return page(ctx, 'You won', `<div class="center panel-msg"><h1>You won</h1><p class="prize" role="status">${esc(prizeName(item.prize))}</p>
      <p>It’s in your inventory. Contact Kodex on Discord to claim it.</p><a class="btn" href="/inventory/${item.id}">Open prize</a></div>`, { session: s });
  }
  if (!slot) return message(ctx, 200, 'No spin available', 'Spins were for the first 100 members to sign in, and each member gets one.', '<a class="btn" href="/inventory">Your inventory</a>');
  return page(ctx, 'Spin', `<div class="center panel-msg"><h1>Your spin</h1>
    <p>You’re one of the first 100 members. Spin once to win a prize.</p>
    <ul class="odds">${PRIZES.map(p => `<li><span>${esc(p.name)}</span><b>${p.weight}%</b></li>`).join('')}</ul>
    <form method="post" action="/spin"><input type="hidden" name="csrf" value="${esc(s.csrf_token)}"><button class="btn btn-lg" type="submit">Spin</button></form></div>`, { session: s });
}

export async function spinAction(ctx, request) {
  const reject = (text) => new Response(text, { status: 403, headers: { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' } });
  const s = await currentSession(ctx, request);
  if (!s) return reject('Sign in again, then try the spin. Your session has expired or was not found.');
  if (!fromOwnSite(request, new URL(request.url).origin)) return reject(`This request came from another site (${request.headers.get('origin')}). Open the spin from devlounge.cc.`);
  const form = await request.formData().catch(() => null);
  if (form?.get('csrf') !== s.csrf_token) return reject('This page is out of date. Reload it and press Spin again.');
  const prize = drawPrize(), id = randomId(), now = ctx.now();
  // The guarded UPDATE and the inventory row land together or not at all, so a double click can't win twice.
  await ctx.db.batch([
    ['UPDATE spin_slots SET spun_at=?, prize=? WHERE discord_id=? AND spun_at IS NULL AND NOT EXISTS (SELECT 1 FROM alt_links WHERE alt_discord_id=spin_slots.discord_id)', [now, prize.key, s.discord_id]],
    ['INSERT INTO inventory (id, discord_id, prize, created_at) SELECT ?,?,?,? WHERE changes()=1', [id, s.discord_id, prize.key, now]],
    ['INSERT INTO admin_logs (kind, discord_id, detail, created_at) SELECT ?,?,?,? WHERE changes()=1', ['spin', s.discord_id, prize.name, now]],
  ]);
  const won = await ctx.db.one('SELECT id FROM inventory WHERE id=?', [id]);
  return new Response(null, { status: 303, headers: { location: won ? `/spin?won=${id}` : '/spin', 'cache-control': 'no-store' } });
}

export async function inventoryPage(ctx, request) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin('/inventory');
  const items = await ctx.db.all('SELECT id, prize, created_at FROM inventory WHERE discord_id=? ORDER BY created_at DESC, id', [s.discord_id]);
  const list = items.length
    ? `<ul class="items">${items.map(i => `<li><a href="/inventory/${i.id}"><b>${esc(prizeName(i.prize))}</b><small>Won ${esc(stamp(i.created_at))}</small></a></li>`).join('')}</ul>`
    : '<p class="muted">Nothing here yet.</p>';
  return page(ctx, 'Inventory', `<div class="center panel-msg wide"><h1>Your inventory</h1>${spinBanner(await pendingSpin(ctx, s.discord_id))}${list}</div>`, { session: s });
}

export async function itemPage(ctx, request, id) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin(`/inventory/${id}`);
  const item = await ctx.db.one('SELECT id, prize, created_at FROM inventory WHERE id=? AND discord_id=?', [id, s.discord_id]);
  if (!item) return notFound(ctx);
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
