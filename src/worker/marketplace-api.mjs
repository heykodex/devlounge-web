/**
 * The bot's door into the Marketplace. The DevLounge bot holds no marketplace data: slash commands and listing buttons call this signed
 * endpoint, so the website and Discord always read and change the same records. Requests carry an HMAC of the body made with
 * STAFF_API_SECRET, and are only valid for a few minutes. Who is asking comes from the signed body, which only the bot can produce.
 */
import { hex } from './util.mjs';
import { UserError } from './util.mjs';
import { resolveStaff } from './staff-identity.mjs';
import { teamsOf } from './staff-data.mjs';
import { principalFrom } from './staff-permissions.mjs';
import { ID, marketAccess, removePost, postPosition, appPosition, categoryLabel, skillLabel, STATUS_LABEL, TYPES, LIMITS, text, audit } from './marketplace-data.mjs';

const WINDOW = 300;
const HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: HEADERS });
const SNOWFLAKE = /^\d{5,25}$/;

async function sign(secret, data) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}
export const signMarketBody = (secret, timestamp, body) => sign(secret, `${timestamp}.${body}`);
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

const iso = ts => (ts ? new Date(ts * 1000).toISOString() : null);

async function status(ctx, userId) {
  const [posts, apps] = await Promise.all([
    ctx.db.all('SELECT * FROM marketplace_posts WHERE user_discord_id=? ORDER BY created_at DESC, id LIMIT 15', [userId]),
    ctx.db.all('SELECT * FROM skill_applications WHERE user_discord_id=? ORDER BY created_at DESC, id LIMIT 15', [userId]),
  ]);
  return {
    posts: await Promise.all(posts.map(async p => ({ id: p.id, kind: TYPES[p.type].short, category: categoryLabel(p.category), status: STATUS_LABEL[p.status], position: await postPosition(ctx, p), submitted: iso(p.created_at), updated: iso(p.updated_at), url: p.status === 'approved' ? `${ctx.config.siteUrl}/marketplace/p/${p.id}` : null }))),
    applications: await Promise.all(apps.map(async a => ({ id: a.id, kind: 'Skill', category: skillLabel(a.skill, a.tier), status: STATUS_LABEL[a.status], position: await appPosition(ctx, a), submitted: iso(a.created_at), updated: iso(a.updated_at) }))),
  };
}

async function staffAccess(ctx, userId) {
  const member = await ctx.discord.getMember(ctx.config.guildId, userId);
  if (!member) return null;
  const identity = resolveStaff(member.roles ?? [], ctx.staff, await teamsOf(ctx, userId, member.roles));
  if (!identity?.authorized) return null;
  const p = principalFrom(identity, { id: userId, name: member.user?.global_name ?? member.user?.username ?? userId }, { managementIds: ctx.config.managementUserIds });
  return { p, access: marketAccess(p, ctx.market) };
}

async function perform(ctx, body) {
  const user = String(body.userId ?? '');
  if (!SNOWFLAKE.test(user)) throw new UserError('Missing user.');
  const id = String(body.postId ?? '');
  switch (body.action) {
    case 'status': return status(ctx, user);
    case 'typed': return (await import('./market-typed.mjs')).typedListing(ctx, body);
    case 'contact': {
      const p = ID.test(id) && await ctx.db.one("SELECT id, user_discord_id, user_username, title FROM marketplace_posts WHERE id=? AND status='approved'", [id]);
      if (!p) throw new UserError('That listing isn’t live any more.');
      return { userId: p.user_discord_id, username: p.user_username, title: p.title };
    }
    case 'report': {
      const p = ID.test(id) && await ctx.db.one("SELECT id, user_discord_id FROM marketplace_posts WHERE id=? AND status='approved'", [id]);
      if (!p) throw new UserError('That listing isn’t live any more.');
      if (p.user_discord_id === user) throw new UserError('You can’t report your own listing.');
      const form = new FormData(); form.set('reason', String(body.reason ?? ''));
      const reason = text(form, 'reason', 'The reason', LIMITS.reason);
      const now = ctx.now();
      const res = await ctx.db.exec('INSERT OR IGNORE INTO marketplace_reports (post_id, reporter_discord_id, reason, created_at) VALUES (?,?,?,?)', [id, user, reason, now]);
      if (Number(res.rowsAffected) === 1) {
        await ctx.db.batch([audit(id, 'user', { id: user, name: String(body.username ?? user).slice(0, 80) }, 'post.reported', { reason }, now)]);
        const { notifyStaff } = await import('./marketplace.mjs');
        await notifyStaff(ctx, id, 'report', 'Listing reported', `${id} was reported.`, '/market/reports', `r:${user}`);
      }
      return { reported: true, already: Number(res.rowsAffected) !== 1 };
    }
    case 'remove': {
      const p = ID.test(id) && await ctx.db.one('SELECT id, user_discord_id, user_username FROM marketplace_posts WHERE id=?', [id]);
      if (!p) throw new UserError('That listing doesn’t exist.');
      if (p.user_discord_id === user) return { removed: true, discord: (await removePost(ctx, id, { id: user, name: p.user_username }, 'Removed by the person who posted it', { byOwner: true })).discord };
      // Permission is decided here from the person's live Discord roles, not from anything the button carried.
      const who = await staffAccess(ctx, user);
      if (!who?.access.remove) throw new UserError('Only the person who posted it or Marketplace Staff can delete it.');
      const { discord } = await removePost(ctx, id, { id: user, name: who.p.name }, 'Removed from Discord by staff');
      return { removed: true, discord };
    }
    default: throw new UserError('Unknown action.');
  }
}

/** One signed request from the bot: checks it, runs `perform(body)` and answers. Shared by every /internal page. */
export async function signedApi(ctx, request, perform) {
  const secret = ctx.config.staffApiSecret;
  if (!secret) return reply({ error: 'Not configured.' }, 503);
  const raw = await request.text();
  const ts = Number(request.headers.get('x-staff-timestamp')), sig = request.headers.get('x-staff-signature') ?? '';
  if (!Number.isFinite(ts) || Math.abs(ctx.now() - ts) > WINDOW || raw.length > 20000 || !same(sig, await sign(secret, `${ts}.${raw}`))) return reply({ error: 'Not allowed.' }, 401);
  let body;
  try { body = JSON.parse(raw); } catch { return reply({ error: 'Bad request.' }, 400); }
  try { return reply({ ok: true, ...await perform(body) }); }
  catch (e) {
    if (e instanceof UserError) return reply({ ok: false, error: e.message }, 200);
    console.error('internal api', e.stack ?? e.message);
    return reply({ ok: false, error: 'Something went wrong.' }, 500);
  }
}
export const handleMarketApi = (ctx, request) => signedApi(ctx, request, body => perform(ctx, body));
