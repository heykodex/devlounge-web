/** Marketplace rules shared by the public site, the staff dashboard and the bot's signed API: validation, queue positions, Discord publishing, skill roles. */
import { SKILLS, TIERS, SKILL_ROLES, LISTING_CHANNELS, POSTING_LOGS_CHANNEL_ID, MARKETPLACE_STAFF_CHANNEL_ID, PERMISSIONS, BADGE_ROLES } from '../../config/marketplace-roles.ts';
import { UserError, randomId } from './util.mjs';
import { esc } from './web.mjs';
import { notifyStmt } from './staff-data.mjs';
import { directory } from './staff-data.mjs';

// --- Configuration ----------------------------------------------------------------------------------------------
const numeric = v => (/^\d{5,25}$/.test(String(v ?? '')) ? String(v) : null);
/** The config file, read once into lookups that return null for anything not filled in yet. */
export function marketConfig(source = { SKILLS, TIERS, SKILL_ROLES, LISTING_CHANNELS, POSTING_LOGS_CHANNEL_ID, MARKETPLACE_STAFF_CHANNEL_ID, PERMISSIONS, BADGE_ROLES }) {
  const roleToSkill = new Map();
  for (const s of source.SKILLS) source.TIERS.forEach((_, i) => { const id = numeric(source.SKILL_ROLES[s.slug]?.[['STARTER', 'EVOLVING', 'MASTER'][i]]); if (id) roleToSkill.set(id, { skill: s.slug, tier: i + 1 }); });
  return {
    skills: source.SKILLS, tiers: source.TIERS, permissions: source.PERMISSIONS,
    roleId: (skill, tier) => numeric(source.SKILL_ROLES[skill]?.[['STARTER', 'EVOLVING', 'MASTER'][tier - 1]]),
    channelId: (type, category) => numeric(source.LISTING_CHANNELS[type]?.[category]),
    logsChannel: numeric(source.POSTING_LOGS_CHANNEL_ID), staffChannel: numeric(source.MARKETPLACE_STAFF_CHANNEL_ID),
    roleToSkill,
    badges: Object.values(source.BADGE_ROLES ?? {}).map(b => ({ role: numeric(b.role), label: b.label })).filter(b => b.role),
  };
}
export const CATEGORY = Object.fromEntries(SKILLS.map(s => [s.slug, s]));
export const categoryLabel = slug => CATEGORY[slug]?.label ?? slug;
export const skillLabel = (slug, tier) => `${TIERS[tier - 1]} ${CATEGORY[slug]?.role ?? slug}`;

export const TYPES = { LFD: { name: 'Looking For Developers', short: 'LFD', blurb: 'You want to hire someone for a project.' }, FH: { name: 'For Hire', short: 'FH', blurb: 'You’re a developer offering your services.' } };
export const METHODS = { robux: 'Robux', paypal: 'PayPal', cashapp: 'Cash App', bank: 'Bank Transfer' };
export const PAY_TYPES = {
  upfront: ['Up-front', 'The full amount is paid before the work starts.'],
  after: ['After Completion', 'The full amount is paid once the work is delivered.'],
  partial: ['Partially: 50% Up-front, 50% After Job', 'Half is paid before the work starts and half when it’s delivered.'],
  hourly: ['Per Hour', 'The amount is charged for each hour of work.'],
};
export const AI_USAGE = { none: 'No Generative AI', partial: 'Partially Generative AI', full: 'Fully Generative AI' };
export const STATUS_LABEL = { queued: 'In Queue', reviewing: 'Under Review', approved: 'Approved', rejected: 'Rejected', removed: 'Removed' };
export const LIMITS = { title: [5, 100], description: [30, 2000], experience: [10, 600], reason: [5, 1000], links: 5, images: 4, imageBytes: 3 * 1024 * 1024, totalBytes: 9 * 1024 * 1024, examples: [3, 15], proof: 6, maxAmount: 10_000_000 };

export const ID = /^(MK|SK)-[A-HJ-NP-Z2-9]{8}$/;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newId = prefix => `${prefix}-${[...crypto.getRandomValues(new Uint8Array(8))].map(b => ALPHABET[b & 31]).join('')}`;

// --- Staff permissions ------------------------------------------------------------------------------------------
const NAMES = { 1: 'TRIAL', 2: 'BASE', 3: 'SENIOR', 4: 'HEAD' };
/** What this person may do in the Marketplace department. Administrators and management can do everything. */
export function marketAccess(p, config) {
  const rank = p.ranks?.MARKETPLACE_STAFF ?? 0;
  const top = p.access.has('ADMINISTRATOR') || (p.ranks?.ADMINISTRATOR ?? 0) >= p.adminMin || p.managementIds.includes(p.id);
  if (top) return { member: true, listings: true, skillTiers: [1, 2, 3], history: true, remove: true, all: true, rank: 4, top: true };
  const perm = config.permissions[NAMES[rank]];
  return perm ? { member: true, ...perm, skillTiers: [...perm.skillTiers], rank, top: false } : { member: false, listings: false, skillTiers: [], history: false, remove: false, all: false, rank: 0, top: false };
}

// --- Validation -------------------------------------------------------------------------------------------------
export function text(form, key, label, [min, max], { optional = false } = {}) {
  const value = String(form.get(key) ?? '').replace(/\r\n?/g, '\n').trim();
  if (!value && optional) return '';
  if (!value) throw new UserError(`${label} is required.`);
  if (value.length < min) throw new UserError(`${label} needs at least ${min} characters.`);
  if (value.length > max) throw new UserError(`${label} must be ${max} characters or fewer.`);
  return value;
}
/** Money in hundredths. Zero, negative, non-numbers and fractions of a Robux are refused. */
export function parseAmount(raw, method) {
  const s = String(raw ?? '').trim().replace(/[,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new UserError('Enter the payment amount as a number greater than zero, like 500 or 25.50.');
  const value = Math.round(Number(s) * 100);
  if (!(value > 0)) throw new UserError('The payment amount must be greater than zero.');
  if (value > LIMITS.maxAmount * 100) throw new UserError('That amount is too large.');
  if (method === 'robux' && value % 100) throw new UserError('Robux amounts must be whole numbers.');
  return value;
}
export function money(hundredths, method) {
  if (method === 'robux') return `${(hundredths / 100).toLocaleString('en-GB')} Robux`;
  return `$${(hundredths / 100).toLocaleString('en-GB', { minimumFractionDigits: hundredths % 100 ? 2 : 0 })} USD`;
}
/** How and when it's paid, as shown to people. Typed listings may not say; that is shown, never guessed. */
const unstated = (post, what) => JSON.parse(post.unstated_json || '[]').includes(what);
export const methodLabel = post => (unstated(post, 'method') ? 'Not said, ask first' : METHODS[post.payment_method]);
export const payLabel = post => (unstated(post, 'pay') ? 'Not said, ask first' : PAY_TYPES[post.payment_type][0]);
export function oneOf(form, key, allowed, label) {
  const v = String(form.get(key) ?? '');
  if (!Object.hasOwn(allowed, v)) throw new UserError(`Choose a valid ${label}.`);
  return v;
}
const YOUTUBE = /^(www\.|m\.)?(youtube\.com|youtu\.be)$/;
export function cleanLink(raw, { youtube = false } = {}) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { throw new UserError(`“${String(raw).slice(0, 50)}” isn’t a full link. Links must start with https://`); }
  if (u.protocol !== 'https:' || u.username || u.password || u.href.length > 500) throw new UserError('Links must start with https:// and be under 500 characters.');
  if (youtube && !YOUTUBE.test(u.hostname)) throw new UserError('Videos can only be shared as YouTube links.');
  return u.href;
}
export const isYoutube = href => { try { return YOUTUBE.test(new URL(href).hostname); } catch { return false; } };
export function links(form, key, max, { youtubeOnly = false } = {}) {
  const found = [...new Set(String(form.get(key) ?? '').split('\n').map(s => s.trim()).filter(Boolean))];
  if (found.length > max) throw new UserError(`Add up to ${max} links.`);
  return found.map(l => cleanLink(l, { youtube: youtubeOnly }));
}
const sniff = b => (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png'
  : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
  : b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 ? 'image/gif'
  : b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 ? 'image/webp' : null);
/** Images are checked by their content, not their name. */
export async function images(form, key, max, budget = LIMITS.totalBytes) {
  const files = form.getAll(key).filter(f => typeof f !== 'string' && f.size > 0);
  if (files.length > max) throw new UserError(`Add up to ${max} images.`);
  let total = 0;
  const out = [];
  for (const f of files) {
    if (f.size > LIMITS.imageBytes) throw new UserError(`An image is over ${LIMITS.imageBytes / 1048576} MB.`);
    if ((total += f.size) > budget) throw new UserError(`Images can add up to ${budget / 1048576} MB in total.`);
    const bytes = new Uint8Array(await f.arrayBuffer()), mime = sniff(bytes);
    if (!mime) throw new UserError('Images must be PNG, JPEG, WebP or GIF files.');
    out.push({ bytes, mime });
  }
  return out;
}
export const mediaStmts = (table, fk, id, linkList, imageList, now, kinds = {}) => [
  ...linkList.map(l => [`INSERT INTO ${table} (id, ${fk}, kind, url, created_at) VALUES (?,?,?,?,?)`, [randomId(), id, kinds[l] ?? 'link', l, now]]),
  ...imageList.map(i => [`INSERT INTO ${table} (id, ${fk}, kind, mime_type, size_bytes, data, created_at) VALUES (?,?,?,?,?,?,?)`, [randomId(), id, 'image', i.mime, i.bytes.length, i.bytes, now]]),
];
export async function dedupeHash(...parts) {
  const data = new TextEncoder().encode(parts.map(p => String(p).toLowerCase().replace(/\s+/g, ' ').trim()).join('\u0000'));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(b => b.toString(16).padStart(2, '0')).join('');
}

// --- Queue ------------------------------------------------------------------------------------------------------
/** Position among the submissions still waiting in the same queue: 1 is next. It's counted, never stored, so it can't drift. */
export async function postPosition(ctx, p) {
  if (!['queued', 'reviewing'].includes(p.status)) return null;
  const r = await ctx.db.one(`SELECT COUNT(*) n FROM marketplace_posts WHERE type=? AND status IN ('queued','reviewing') AND (created_at<? OR (created_at=? AND id<=?))`, [p.type, p.created_at, p.created_at, p.id]);
  return Number(r.n);
}
export async function appPosition(ctx, a) {
  if (!['queued', 'reviewing'].includes(a.status)) return null;
  const r = await ctx.db.one(`SELECT COUNT(*) n FROM skill_applications WHERE status IN ('queued','reviewing') AND (created_at<? OR (created_at=? AND id<=?))`, [a.created_at, a.created_at, a.id]);
  return Number(r.n);
}

// --- Audit and notifications ------------------------------------------------------------------------------------
export const audit = (ref, actorType, actor, action, detail, now) =>
  ['INSERT INTO marketplace_audit_logs (ref, actor_type, actor_id, actor_name, action, detail, at) VALUES (?,?,?,?,?,?,?)', [ref, actorType, actor?.id ?? null, actor?.name ?? 'DevLounge', action, detail == null ? null : JSON.stringify(detail), now]];
export const userNotice = (user, ref, kind, title, body, link, key, now) =>
  ['INSERT OR IGNORE INTO marketplace_notifications (user_discord_id, ref, kind, title, body, link, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?,?)', [user, ref, kind, title, body, link, `${kind}:${ref}:${key}`, now]];
export const staffNotice = (userId, ref, kind, title, body, link, key, now) => notifyStmt(userId, kind, title, body, link, `${kind}:${ref}:${key}:${userId}`, now);
/** Everyone in Marketplace Staff who has opened the portal, so they see it in the dashboard. */
export async function marketStaff(ctx) {
  return (await ctx.db.all('SELECT user_id FROM staff_activity WHERE departments LIKE ?', ['%"marketplace"%']).catch(() => [])).map(r => r.user_id);
}
const MAX_DM = 5;
async function sendDm(ctx, row) {
  const link = row.link ? `${ctx.config.siteUrl}${row.link}` : null;
  try {
    await ctx.discord.dm(row.user_discord_id, { embeds: [{ title: row.title, description: link ? `${row.body}\n\n${link}` : row.body, ...(link && { url: link }), color: 0x0a9bff, footer: { text: row.ref } }], allowed_mentions: { parse: [] } });
    await ctx.db.exec('UPDATE marketplace_notifications SET dm_delivered_at=?, dm_attempts=dm_attempts+1 WHERE id=?', [ctx.now(), row.id]);
  } catch (e) {
    const attempts = e?.code === 50007 ? MAX_DM : Number(row.dm_attempts) + 1;
    await ctx.db.exec('UPDATE marketplace_notifications SET dm_attempts=? WHERE id=?', [attempts, row.id]).catch(() => {});
    console.error('marketplace DM failed', row.id, e?.code ?? e?.message);
  }
}
/** A failed DM never undoes a decision: the portal notification is already saved, and housekeeping tries again. */
export async function deliverDms(ctx, ref) {
  const rows = await ctx.db.all('SELECT * FROM marketplace_notifications WHERE ref=? AND dm_delivered_at IS NULL AND dm_attempts<? ORDER BY id', [ref, MAX_DM]).catch(() => []);
  for (const row of rows) await sendDm(ctx, row);
}
export async function retryDms(ctx) {
  const rows = await ctx.db.all('SELECT * FROM marketplace_notifications WHERE dm_delivered_at IS NULL AND dm_attempts<? AND created_at>? ORDER BY id LIMIT 25', [MAX_DM, ctx.now() - 86400]);
  for (const row of rows) await sendDm(ctx, row);
}
export async function pingStaff(ctx, text) {
  const channel = ctx.market.staffChannel;
  if (channel) await ctx.discord.send(channel, { content: text, allowed_mentions: { parse: [] } }).catch(e => console.error('marketplace staff ping failed', e?.message));
}

// --- Skills, read live from Discord ------------------------------------------------------------------------------
/** Skill roles this member actually has, matched against the configured role IDs. Nothing the user types is trusted. */
export async function verifiedSkills(ctx, discordId) {
  const member = await ctx.discord.getMember(ctx.config.guildId, discordId);
  if (!member) return { member: null, tiers: {}, badges: [] };
  const tiers = {};
  for (const roleId of member.roles ?? []) { const hit = ctx.market.roleToSkill.get(roleId); if (hit && (tiers[hit.skill] ?? 0) < hit.tier) tiers[hit.skill] = hit.tier; }
  const badges = ctx.market.badges.filter(b => (member.roles ?? []).includes(b.role)).map(b => b.label);
  return { member, tiers, badges };
}
export const skillList = tiers => Object.entries(tiers).map(([skill, tier]) => skillLabel(skill, tier));
/** The highest tier someone holds in a skill: their live Discord roles, plus anything a staff approval already granted. */
export async function heldTiers(ctx, discordId) {
  const { member, tiers } = await verifiedSkills(ctx, discordId);
  const granted = await ctx.db.all("SELECT skill, MAX(tier) tier FROM skill_applications WHERE user_discord_id=? AND status='approved' AND role_state='granted' GROUP BY skill", [discordId]);
  for (const g of granted) tiers[g.skill] = Math.max(tiers[g.skill] ?? 0, Number(g.tier));
  return { member, tiers };
}

// --- Discord: publishing ------------------------------------------------------------------------------------------
const BLUE = 0x0a9bff;
const trim = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const linkLines = list => list.map((l, i) => `[Link ${i + 1}](${l})`).join(', ');
export const listingUrl = (ctx, id) => `${ctx.config.siteUrl}/marketplace/p/${id}`;

/** The listing card. It never includes who approved it. */
export function listingMessage(ctx, post, media, { removed = false } = {}) {
  const url = listingUrl(ctx, post.id), pics = media.filter(m => m.kind === 'image').slice(0, 4), refs = media.filter(m => m.kind === 'link').map(m => m.url);
  const fh = post.type === 'FH', skills = JSON.parse(post.skills_json || '[]'), badges = JSON.parse(post.badges_json || '[]');
  if (removed) return { embeds: [{ title: trim(post.title, 200), description: 'This listing was removed.', color: 0x3a4250, footer: { text: `Post ID: ${post.id} • Removed` } }], components: [], allowed_mentions: { parse: [] } };
  const fields = [
    { name: 'Payment', value: money(post.amount_hundredths, post.payment_method), inline: true },
    { name: 'Payment Method', value: methodLabel(post), inline: true },
    { name: 'Payment Type', value: payLabel(post), inline: true },
    { name: 'Category', value: categoryLabel(post.category), inline: true },
    ...(fh && badges.length ? [{ name: 'Badges', value: trim(badges.join('\n'), 1000), inline: true }] : []),
    ...(fh && skills.length ? [{ name: 'Verified Skills', value: trim(skills.join('\n'), 1000), inline: true }] : []),
    ...(refs.length ? [{ name: fh ? 'Past Work' : 'References', value: trim(linkLines(refs), 1000) }] : []),
    { name: 'Contact', value: `<@${post.user_discord_id}> (${post.user_username})` },
  ];
  const embed = { author: { name: `${post.user_username} • ${fh ? 'For Hire' : 'Looking For Developers'}` }, title: trim(post.title, 250), url, description: trim(post.description, 3500), fields, color: BLUE, footer: { text: `Post ID: ${post.id} • Approved` }, ...(pics[0] && { image: { url: `${ctx.config.siteUrl}/marketplace/media/${pics[0].id}` } }) };
  // Embeds that share a url are shown as one gallery, so extra images ride along as their own embeds.
  const extra = pics.slice(1).map(m => ({ url, image: { url: `${ctx.config.siteUrl}/marketplace/media/${m.id}` } }));
  if (extra.length) embed.url = url;
  const buttons = [
    { type: 2, style: 1, label: 'Contact', custom_id: `mk:contact:${post.id}` },
    { type: 2, style: 2, label: 'Delete', custom_id: `mk:remove:${post.id}` },
    { type: 2, style: 4, label: 'Report', custom_id: `mk:report:${post.id}` },
    { type: 2, style: 5, label: 'View on website', url },
  ];
  return { embeds: [embed, ...extra], components: [{ type: 1, components: buttons }], allowed_mentions: { parse: [] } };
}

/**
 * Posts an approved listing to its channel, once. The publication row is the record of where it went: if it says
 * published, nothing is sent again, so approving twice (or retrying) can never post a duplicate.
 */
export async function publishPost(ctx, id) {
  const post = await ctx.db.one("SELECT * FROM marketplace_posts WHERE id=? AND status='approved'", [id]);
  if (!post) return { ok: false, error: 'This listing isn’t approved.' };
  const channel = ctx.market.channelId(post.type, post.category), now = ctx.now();
  if (!channel) {
    await ctx.db.exec(`INSERT INTO marketplace_post_publications (post_id, guild_id, channel_id, state, error, updated_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT (post_id) DO UPDATE SET state='failed', error=excluded.error, updated_at=excluded.updated_at WHERE state!='published'`,
      [id, ctx.config.guildId, 'unset', 'failed', `No Discord channel is configured for ${post.type} ${categoryLabel(post.category)}.`, now]);
    return { ok: false, error: `No Discord channel is configured for ${post.type} ${categoryLabel(post.category)}.` };
  }
  await ctx.db.exec('INSERT OR IGNORE INTO marketplace_post_publications (post_id, guild_id, channel_id, state, updated_at) VALUES (?,?,?,?,?)', [id, ctx.config.guildId, channel, 'pending', now]);
  // Whoever flips pending/failed to "publishing" owns the send. A second approval, a double click or a retry finds nothing to claim.
  const claimed = await ctx.db.exec("UPDATE marketplace_post_publications SET state='publishing', channel_id=?, attempts=attempts+1, updated_at=? WHERE post_id=? AND state IN ('pending','failed')", [channel, now, id]).catch(() => null);
  if (!claimed || Number(claimed.rowsAffected) !== 1) return { ok: true, already: true };
  try {
    // Badges follow the person: read their roles again now, so a badge earned since they submitted shows up.
    if (post.type === 'FH') {
      const { badges } = await verifiedSkills(ctx, post.user_discord_id).catch(() => ({ badges: null }));
      if (badges) { post.badges_json = JSON.stringify(badges); await ctx.db.exec('UPDATE marketplace_posts SET badges_json=? WHERE id=?', [post.badges_json, id]); }
    }
    const media = await ctx.db.all('SELECT id, kind, url FROM marketplace_post_media WHERE post_id=? ORDER BY created_at, id', [id]);
    const card = listingMessage(ctx, post, media);
    let where = channel;
    const message = await ctx.discord.send(channel, card).catch(async e => {
      if (e?.code !== 50008) throw e; // 50008: a forum, where every listing is its own post
      const thread = await ctx.discord.startPost(channel, trim(post.title, 100), card);
      return { id: (where = thread.id) };
    });
    await ctx.db.exec("UPDATE marketplace_post_publications SET state='published', channel_id=?, message_id=?, error=NULL, published_at=?, updated_at=? WHERE post_id=?", [where, message.id, ctx.now(), ctx.now(), id]);
    return { ok: true, messageId: message.id };
  } catch (e) {
    const why = e?.code === 50013 || e?.code === 50001 ? 'The DevLounge bot can’t post in that channel. Check its permissions.' : e?.code === 40067 ? 'That forum needs a tag on every post. Turn that off in the forum’s settings.' : 'Discord couldn’t post the listing.';
    await ctx.db.exec("UPDATE marketplace_post_publications SET state='failed', error=?, updated_at=? WHERE post_id=?", [why, ctx.now(), id]);
    console.error('marketplace publish failed', id, e?.code ?? e?.message);
    return { ok: false, error: why };
  }
}

/** Hourly: posts listings that were approved before their channel was set up. */
export async function publishWaiting(ctx) {
  const rows = await ctx.db.all("SELECT u.post_id, p.type, p.category FROM marketplace_post_publications u JOIN marketplace_posts p ON p.id=u.post_id WHERE u.state='failed' AND u.channel_id='unset' AND p.status='approved' ORDER BY p.reviewed_at LIMIT 3");
  for (const r of rows) if (ctx.market.channelId(r.type, r.category)) await publishPost(ctx, r.post_id);
}

/** Takes a listing down: the website record first, then the Discord message is rewritten as removed. */
export async function removePost(ctx, id, actor, reason, { byOwner = false } = {}) {
  const post = await ctx.db.one('SELECT * FROM marketplace_posts WHERE id=?', [id]);
  if (!post) throw new UserError('That listing doesn’t exist.');
  const now = ctx.now();
  const res = await ctx.db.batch([
    ["UPDATE marketplace_posts SET status='removed', removed_by=?, removed_by_name=?, removed_at=?, removed_reason=?, updated_at=? WHERE id=? AND status IN ('approved','queued','reviewing')", [actor.id, actor.name, now, reason || null, now, id]],
    ["UPDATE marketplace_reports SET status='actioned', handled_by=?, handled_by_name=?, handled_at=? WHERE post_id=? AND status='open' AND changes()=1", [actor.id, actor.name, now, id]],
    audit(id, 'staff', actor, byOwner ? 'post.removed_by_owner' : 'post.removed', { reason: reason || null }, now),
  ]);
  if (Number(res[0].rowsAffected) !== 1) throw new UserError('That listing was already removed or isn’t live.');
  const pub = await ctx.db.one("SELECT * FROM marketplace_post_publications WHERE post_id=? AND message_id IS NOT NULL", [id]);
  let discord = true;
  if (pub) {
    const media = await ctx.db.all('SELECT id, kind, url FROM marketplace_post_media WHERE post_id=?', [id]);
    try { await ctx.discord.editMessage(pub.channel_id, pub.message_id, listingMessage(ctx, post, media, { removed: true })); await ctx.db.exec("UPDATE marketplace_post_publications SET state='removed', error=NULL, updated_at=? WHERE post_id=?", [ctx.now(), id]); }
    catch (e) { discord = false; await ctx.db.exec('UPDATE marketplace_post_publications SET error=?, updated_at=? WHERE post_id=?', ['The Discord message could not be updated.', ctx.now(), id]); console.error('marketplace remove failed', id, e?.code ?? e?.message); }
  }
  return { post, discord };
}

// --- Skill applications: roles, log, private evidence -------------------------------------------------------------
export async function grantRole(ctx, app, actor) {
  const role = ctx.market.roleId(app.skill, app.tier), now = ctx.now();
  let state = 'granted', error = null;
  if (!role) { state = 'failed'; error = `No Discord role is configured for ${skillLabel(app.skill, app.tier)}.`; }
  else {
    // Never skip a tier, even if staff approve out of order.
    const { tiers } = await heldTiers(ctx, app.user_discord_id).catch(() => ({ tiers: {} }));
    if (app.tier > 1 && (tiers[app.skill] ?? 0) < app.tier - 1) { state = 'failed'; error = `They need ${skillLabel(app.skill, app.tier - 1)} first.`; }
    else try { await ctx.discord.addRole(ctx.config.guildId, app.user_discord_id, role, `Skill application ${app.id} approved`); }
    catch (e) { state = 'failed'; error = e?.code === 10007 ? 'They’re no longer in the server.' : e?.code === 50013 ? 'The DevLounge bot’s role is below that skill role, or it can’t manage roles.' : 'Discord couldn’t assign the role.'; console.error('skill role failed', app.id, e?.code ?? e?.message); }
  }
  await ctx.db.batch([
    ['UPDATE skill_applications SET role_state=?, role_error=?, role_attempts=role_attempts+1, role_granted_at=?, updated_at=? WHERE id=?', [state, error, state === 'granted' ? now : null, now, app.id]],
    audit(app.id, actor ? 'staff' : 'system', actor, state === 'granted' ? 'role.granted' : 'role.failed', { role, error }, now),
  ]);
  return { state, error };
}

/** Posts the decision to #posting-logs. Only when that works are the uploaded files deleted. */
export async function logAndPurge(ctx, appId) {
  const app = await ctx.db.one("SELECT * FROM skill_applications WHERE id=? AND status IN ('approved','rejected')", [appId]);
  if (!app) return { ok: false };
  if (app.log_state === 'posted') { await purge(ctx, app); return { ok: true }; }
  const channel = ctx.market.logsChannel;
  const fail = async error => { await ctx.db.exec("UPDATE skill_applications SET log_state='failed', log_error=?, updated_at=? WHERE id=?", [error, ctx.now(), appId]); return { ok: false, error }; };
  if (!channel) return fail('The #posting-logs channel isn’t configured, so the evidence has been kept.');
  const fields = [
    { name: 'Application', value: app.id, inline: true }, { name: 'Applicant', value: `<@${app.user_discord_id}> (${app.user_username})`, inline: true },
    { name: 'Skill and tier', value: skillLabel(app.skill, app.tier), inline: true }, { name: 'Decision', value: app.status === 'approved' ? 'Approved' : 'Rejected', inline: true },
    { name: 'Reviewer', value: `${app.reviewer_name}`, inline: true }, { name: 'Decided', value: `<t:${app.reviewed_at}:f>`, inline: true },
    ...(app.status === 'rejected' ? [{ name: 'Reason', value: trim(app.reject_reason, 1000) }] : [{ name: 'Discord role', value: app.role_state === 'granted' ? 'Assigned' : `Not assigned yet${app.role_error ? `: ${app.role_error}` : ''}` }]),
  ];
  try {
    const message = await ctx.discord.send(channel, { embeds: [{ title: `Skill application ${app.status}`, color: app.status === 'approved' ? 0x35d49a : 0xff8093, fields }], allowed_mentions: { parse: [] } });
    await ctx.db.exec("UPDATE skill_applications SET log_state='posted', log_error=NULL, log_message_id=?, updated_at=? WHERE id=?", [message.id, ctx.now(), appId]);
  } catch (e) { console.error('posting log failed', appId, e?.code ?? e?.message); return fail('Discord couldn’t post to #posting-logs, so the evidence has been kept.'); }
  await purge(ctx, { ...app, log_state: 'posted' });
  return { ok: true };
}
/** Deletes the uploaded files and proof links. The application, decision and audit trail stay. */
async function purge(ctx, app) {
  if (app.log_state !== 'posted' || app.evidence_purged_at) return;
  const now = ctx.now();
  await ctx.db.batch([
    ["UPDATE skill_application_examples SET data=NULL, url=CASE WHEN kind='image' THEN NULL ELSE url END WHERE application_id=?", [app.id]],
    ['UPDATE skill_application_evidence SET data=NULL, url=NULL WHERE application_id=?', [app.id]],
    ["UPDATE skill_applications SET evidence_purged_at=?, updated_at=? WHERE id=? AND evidence_purged_at IS NULL AND log_state='posted'", [now, now, app.id]],
    audit(app.id, 'system', null, 'evidence.deleted', null, now),
  ]);
}
/** Hourly: finishes any log that failed, and any evidence still waiting on one. */
export async function retryLogs(ctx) {
  const rows = await ctx.db.all("SELECT id FROM skill_applications WHERE status IN ('approved','rejected') AND evidence_purged_at IS NULL AND reviewed_at IS NOT NULL ORDER BY reviewed_at LIMIT 10");
  for (const r of rows) await logAndPurge(ctx, r.id).catch(e => console.error('log retry failed', r.id, e.message));
}
export { esc };
export { SKILLS, TIERS };
