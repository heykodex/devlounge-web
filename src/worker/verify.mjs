/** Verification pages: the steps, the launch spin, inventory, connections and the admin logs. */
import { randomId, fromOwnSite } from './util.mjs';
import { currentSession } from './auth.mjs';
import { browserFrom, checkAccount, currentRoblox, isVerified, giveVerifiedRole } from './verify-checks.mjs';
import { page, message, esc, stamp, SECURITY_HEADERS, notFound, mascot } from './web.mjs';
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

/** One spin for each of the first 100 real accounts. Losing a race for the last slots simply means no slot. */
export async function grantSpin(ctx, discordId, now) {
  await ctx.db.exec(
    `INSERT OR IGNORE INTO spin_slots (discord_id, slot, granted_at)
     SELECT ?, (SELECT COALESCE(MAX(slot),0)+1 FROM spin_slots), ? WHERE (SELECT COUNT(*) FROM spin_slots) < ?`, [discordId, now, SPIN_LIMIT]);
}
export const pendingSpin = (ctx, discordId) => ctx.db.one('SELECT slot FROM spin_slots WHERE discord_id=? AND spun_at IS NULL AND NOT EXISTS (SELECT 1 FROM alt_links WHERE alt_discord_id=spin_slots.discord_id)', [discordId]);

const needLogin = path => new Response(null, { status: 303, headers: { location: `/signup?return=${encodeURIComponent(path)}`, 'cache-control': 'no-store' } });
const spinBanner = pending => pending ? '<p class="notice-bar"><b>You have a spin.</b> You were one of the first 100 members. <a href="/spin">Spin now</a></p>' : '';

const BLOXLINK = 'https://blox.link/verify';
const step = (done, title, text, action = '') => `<li class="connect-card${done ? ' is-done' : ''}"><div><h2>${done ? '<span class="tick" aria-hidden="true">✓</span> ' : ''}${title}</h2><p>${text}</p></div>${action}</li>`;
const checkAgain = (s, label, style = 'btn-ghost') => `<form method="post" action="/connections"><input type="hidden" name="csrf" value="${esc(s.csrf_token)}"><button class="btn btn-sm ${style}" type="submit">${label}</button></form>`;

export async function connectionsPage(ctx, request, url) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin('/connections');
  const [row, alt, link] = await Promise.all([
    ctx.db.one('SELECT status FROM verify_checks WHERE discord_id=?', [s.discord_id]),
    ctx.db.one('SELECT 1 found FROM alt_links WHERE alt_discord_id=?', [s.discord_id]), currentRoblox(ctx, s.discord_id)]);
  const held = !!alt || ['held', 'denied'].includes(row?.status), done = isVerified(ctx, { held, link }), on = !!ctx.config.bloxlinkKey;
  const result = { none: 'Bloxlink doesn’t know your Roblox account yet. Finish linking there, then check again.', busy: 'We couldn’t reach Bloxlink just now. Try again in a few minutes.' }[url?.searchParams.get('roblox')];
  // What was noticed, and about whom, is for staff only.
  const [title, text] = row?.status === 'denied' ? ['We couldn’t verify this account', 'Staff looked at this account and didn’t verify it. If you think that’s wrong, open a ticket and tell us.']
    : held ? ['Almost there', 'Staff need to take a quick look at your account before you get the Verified role. This also happens to real members, for example if you share a computer or Wi-Fi with someone here. You don’t have to do anything, and we message you once you’re in.']
    : done ? ['You’re verified', on && !link ? 'You’re all set. You can also link your Roblox account.' : 'You’re all set. Welcome to DevLounge.']
    : ['One step left', 'Link your Roblox account to finish.'];
  const roblox = !on ? step(false, 'Roblox', 'Link your Roblox account to your Discord account.', '<button class="btn btn-sm btn-ghost" type="button" disabled>Coming soon</button>')
    : link ? step(true, 'Roblox', `Linked to <b>${esc(link.username ?? link.roblox_id)}</b> through Bloxlink.`, checkAgain(s, 'Refresh'))
    : step(false, 'Roblox', 'If you use Bloxlink in any server, we find your account for you. You log in on roblox.com, never here.',
      `<div class="card-actions"><a class="btn btn-sm" href="${BLOXLINK}" target="_blank" rel="noopener noreferrer">Link with Bloxlink</a>${checkAgain(s, 'I’ve linked it')}</div>`);
  return page(ctx, title, `<div class="center panel-msg wide">
    <h1>${title}</h1><p>${text}</p>
    ${result && !link ? `<p class="notice-bar" role="status">${result}</p>` : ''}${done ? spinBanner(await pendingSpin(ctx, s.discord_id)) : ''}
    <ul class="steps">${step(true, 'Discord', `Signed in as <b>${esc(s.username)}</b>.`)}${roblox}</ul>
    ${held ? '<a class="btn btn-sm btn-ghost" href="/tickets/new/help">Open a ticket</a>' : ''}
    <p class="fine">DevLounge staff never ask for your password, cookie or login code.</p>
    <p><a href="/inventory">Your inventory</a></p></div>`, { session: s });
}

/** "I've linked it": asks Bloxlink again and runs the same checks as signing in. */
export async function connectionsAction(ctx, request) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin('/connections');
  const form = await request.formData().catch(() => null);
  if (!fromOwnSite(request, new URL(request.url).origin) || form?.get('csrf') !== s.csrf_token) return message(ctx, 403, 'This page is out of date', 'Go back, reload it and try again.', '<a class="btn" href="/connections">Go back</a>');
  const browser = browserFrom(request), check = await checkAccount(ctx, { id: s.discord_id, username: s.username }, request, browser.id, { force: true });
  if (isVerified(ctx, check)) { await grantSpin(ctx, s.discord_id, ctx.now()); await giveVerifiedRole(ctx, s.discord_id); }
  return new Response(null, { status: 303, headers: { location: `/connections${check.failed ? '?roblox=busy' : check.link ? '' : '?roblox=none'}`, 'cache-control': 'no-store', 'set-cookie': browser.setCookie } });
}

export async function spinPage(ctx, request, url) {
  const s = await currentSession(ctx, request);
  if (!s) return needLogin('/spin');
  const slot = await pendingSpin(ctx, s.discord_id);
  if (url.searchParams.get('won')) {
    const item = await ctx.db.one('SELECT id, prize FROM inventory WHERE id=? AND discord_id=?', [url.searchParams.get('won'), s.discord_id]);
    if (item) return page(ctx, 'You won', `<div class="center panel-msg">${mascot('win')}<h1>You won</h1><p class="prize" role="status">${esc(prizeName(item.prize))}</p>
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
  return plain(200, `<h1>Admin logs</h1><p>Only main accounts keep an address. Alt accounts are linked to their main one and their address is deleted. Moderators decide about held accounts in the staff portal, under Verification.</p>
    <h2>Main accounts and saved addresses (${ips.length})</h2>${table(['Discord ID', 'Address', 'First seen', 'Last seen'], ips.map(r => row([r.discord_id, r.ip, stamp(r.first_seen_at), stamp(r.last_seen_at)])))}
    <h2>Alt accounts (${alts.length})</h2>${table(['Alt', 'Main account', 'Detected'], alts.map(r => row([r.alt_discord_id, r.main_discord_id, stamp(r.detected_at)])))}
    <h2>Log</h2>${table(['When', 'Event', 'Account', 'Related', 'Detail'], logs.map(r => row([stamp(r.created_at), r.kind, r.discord_id ?? '', r.other_discord_id ?? '', r.detail ?? ''])))}`);
}

/** verify.<domain>: where the Discord button points. */
export function verifyLanding(ctx) {
  const start = `${ctx.config.siteUrl}/auth/discord?return=${encodeURIComponent('/connections')}`, on = !!ctx.config.bloxlinkKey;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Verify | DevLounge</title>
<link rel="icon" href="/assets/favicon.png"><link rel="stylesheet" href="/styles.css"></head>
<body class="app"><main class="app-main wrap"><div class="center panel-msg wide"><img src="/assets/logo.webp" width="54" height="47" alt="">
<h1>Verify your account</h1><p>${on ? 'Log in with Discord, and we find your Roblox account through Bloxlink.' : 'Log in with Discord to show us you’re a real member.'}</p>
<a class="btn btn-lg" href="${esc(start)}">Log in with Discord</a>
<div class="safety"><section><h2>What we see</h2><ul><li>Your Discord ID, username and avatar</li>${on ? '<li>Your Roblox username and when you joined</li>' : ''}<li>Your IP address and a cookie for this browser, to spot alt accounts</li></ul></section>
<section><h2>What we never see</h2><ul><li>Your passwords or email</li><li>Your private messages or friends list</li><li>Anything that lets us use your account</li></ul></section></div>
<p class="fine"><b>Check the address before you log in.</b> Discord’s login is always on discord.com${on ? ' and Roblox’s is always on roblox.com' : ''}. This page is verify.${esc(new URL(ctx.config.siteUrl).hostname)}.</p>
<p class="fine">By continuing you agree to the <a href="${ctx.config.siteUrl}/terms">Terms</a> and <a href="${ctx.config.siteUrl}/privacy">Privacy Policy</a>.</p></div></main></body></html>`,
  { headers: { ...SECURITY_HEADERS, 'content-security-policy': "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'", 'content-type': 'text/html; charset=utf-8' } });
}
