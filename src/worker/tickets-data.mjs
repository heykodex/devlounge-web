/** Support tickets: categories, and what the member pages, the staff inbox and the DevLounge bot share. */
import { randomId, sha256, UserError } from './util.mjs';
import { text, images } from './marketplace-data.mjs';
import { notifyStmt } from './staff-data.mjs';
import { TICKET_TEAMS } from './staff-permissions.mjs';

const short = (id, label, hint, extra = {}) => ({ id, label, hint, size: [2, 150], ...extra });
const long = (id, label, hint, extra = {}) => ({ id, label, hint, long: true, size: [10, 1500], ...extra });
const optional = { optional: true };

/**
 * What each kind of ticket asks for. The first answer is the ticket's title in lists. The DevLounge bot shows the same questions in Discord
 * (src/tickets.mjs in loungebot), where a form holds five questions at most and a label 45 characters. Change both together.
 */
export const CATEGORIES = {
  help: { label: 'General help', about: 'Questions, roles, or something that isn’t working.', fields: [
    short('subject', 'What do you need help with?', 'My Verified role is missing'), long('details', 'Tell us more', 'What happened, and what have you tried?')] },
  scam: { label: 'Report a scam', about: 'Someone scammed you, or tried to.', fields: [
    short('who', 'Who was it?', 'Their username, and Discord ID if you have it'), long('what', 'What happened?', 'Start from the first message and include dates'),
    short('lost', 'What did you lose?', 'Robux, money, an account, or nothing', optional), long('proof', 'Links to proof', 'Message links, listings or profiles', { ...optional, size: [3, 1000] })] },
  report: { label: 'Report a member', about: 'Someone is breaking the rules.', fields: [
    short('who', 'Who are you reporting?', 'Their username, and Discord ID if you have it'), long('what', 'What did they do?', 'Tell us what happened'),
    long('proof', 'Message links', 'Right-click a message and copy its link', { ...optional, size: [3, 1000] })] },
  market: { label: 'Marketplace', about: 'Help with a listing, a review or a deal.', fields: [
    short('subject', 'What is it about?', 'A listing ID such as MK-1234ABCD, or a short title'), long('details', 'What happened?', 'Tell us what you need')] },
  partner: { label: 'Partnership', about: 'Partner your server with DevLounge.', fields: [
    short('server', 'Server name', 'Your server'), short('invite', 'Permanent invite link', 'https://discord.gg/…', { size: [5, 150] }),
    short('members', 'How many members, and how active?', '800 members, about 60 chat every day'), long('about', 'What is your server about?', 'Who it’s for, and who runs it'),
    long('why', 'Why do you want to partner?', 'What would both servers get out of it?')] },
  staff: { label: 'Report a staff member', about: 'Only administrators and founders can read these.', fields: [
    short('who', 'Which staff member?', 'Their username'), long('what', 'What happened?', 'Tell us what they did, and when'), long('proof', 'Links to proof', 'Message links', { ...optional, size: [3, 1000] })] },
};
export const category = id => (Object.hasOwn(CATEGORIES, id ?? '') ? CATEGORIES[id] : null);
export const STATUS_LABEL = { open: 'New', awaiting_user: 'Waiting for member', awaiting_staff: 'Waiting for staff', closed: 'Closed' };
/** The same statuses, in the member's words. */
export const MEMBER_STATUS = { open: 'Sent', awaiting_user: 'Waiting for you', awaiting_staff: 'Waiting for staff', closed: 'Closed' };
export const TICKET = '(TK-[A-HJ-NP-Z2-9]{8})';
export const TICKET_ID = new RegExp(`^${TICKET}$`);
export const MESSAGE_MAX = 2000, IMAGE_MAX = 3;
const OPEN_MAX = 5, HOURLY_MAX = 3, DM_TRIES = 5;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newId = () => `TK-${[...crypto.getRandomValues(new Uint8Array(8))].map(b => ALPHABET[b & 31]).join('')}`;

export const audit = (id, actor, action, detail, now) =>
  ['INSERT INTO support_audit_logs (ticket_id, actor_id, actor_name, action, detail, at) VALUES (?,?,?,?,?,?)', [id, actor.id, actor.name, action, detail ? JSON.stringify(detail) : null, now]];
export const messageStmt = (id, ref, type, actor, body, now) =>
  ['INSERT INTO support_messages (ref, ticket_id, author_type, author_id, author_name, body, created_at) VALUES (?,?,?,?,?,?,?)', [ref, id, type, actor?.id ?? null, actor?.name ?? 'DevLounge', body, now]];
export const imageStmts = (id, ref, list, now) => list.map(i =>
  ['INSERT INTO support_images (id, ticket_id, message_ref, mime_type, data, created_at) VALUES (?,?,?,?,?,?)', [randomId(), id, ref, i.mime, i.bytes, now]]);
export const noticeStmt = (t, title, body, now) =>
  ['INSERT INTO support_notifications (user_discord_id, ticket_id, title, body, created_at) VALUES (?,?,?,?,?)', [t.user_discord_id, t.id, title, body, now]];

/** A chat message: words, pictures, or both. */
export async function readMessage(form) {
  const pics = await images(form, 'images', IMAGE_MAX);
  const body = text(form, 'body', 'A message', [1, MESSAGE_MAX], { optional: pics.length > 0 });
  return { body, pics };
}

/** Staff who should hear about this ticket: its team, and administrators. Only people who have opened the staff portal. */
export async function ticketStaff(ctx, cat) {
  const wanted = [...TICKET_TEAMS[cat], 'admin'];
  const rows = await ctx.db.all('SELECT user_id, name, departments FROM staff_activity ORDER BY name COLLATE NOCASE', []);
  return rows.filter(r => { try { return JSON.parse(r.departments).some(d => wanted.includes(d)); } catch { return false; } });
}
/** At most one staff notification per ticket and person every ten minutes, however fast someone types. */
export const staffNotices = (t, people, title, body, now) =>
  people.map(p => notifyStmt(p.user_id, 'ticket', title, body, `/tickets/${t.id}`, `tk:${t.id}:${title}:${Math.floor(now / 600)}:${p.user_id}`, now));

/** Opens a ticket. `form` holds the answers by field id; `from` is where it was sent from. */
export async function createTicket(ctx, user, cat, form, from) {
  const def = category(cat);
  if (!def) throw new UserError('Pick what your ticket is about.');
  const answers = def.fields.map(f => [f.label, text(form, f.id, `“${f.label}”`, f.size, { optional: f.optional })]).filter(a => a[1]);
  const pics = await images(form, 'images', IMAGE_MAX);
  const now = ctx.now(), json = JSON.stringify(answers), hash = await sha256(`${cat}:${json}`);
  const recent = await ctx.db.all("SELECT id, answers_hash, status, created_at FROM support_tickets WHERE user_discord_id=? AND (status!='closed' OR created_at>?)", [user.id, now - 3600]);
  const same = recent.find(t => t.answers_hash === hash && t.created_at > now - 600);
  if (same) return same.id; // pressed twice
  if (recent.filter(t => t.status !== 'closed').length >= OPEN_MAX) throw new UserError(`You already have ${OPEN_MAX} open tickets. Use one of those, or close one first.`);
  if (recent.filter(t => t.created_at > now - 3600).length >= HOURLY_MAX) throw new UserError('You’ve opened a few tickets in the last hour. Add to one of those, or try again later.');

  const id = newId(), t = { id }, subject = answers[0][1].replace(/\s+/g, ' ').slice(0, 120);
  const people = (await ticketStaff(ctx, cat)).filter(p => p.user_id !== user.id);
  await ctx.db.batch([
    ['INSERT INTO support_tickets (id, category, user_discord_id, user_username, subject, answers_json, answers_hash, user_seen_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [id, cat, user.id, user.name, subject, json, hash, now, now, now]],
    ...imageStmts(id, '', pics, now),
    audit(id, user, 'ticket.created', { from }, now),
    ...staffNotices(t, people, 'New ticket', `${def.label} from ${user.name}.`, now),
  ]);
  if (ctx.config.ticketsChannelId) { // says that there is a ticket, never what is in it
    await ctx.discord.send(ctx.config.ticketsChannelId, {
      embeds: [{ title: 'New ticket', description: def.label, color: 0x0a9bff, footer: { text: id } }],
      components: [{ type: 1, components: [{ type: 2, style: 5, label: 'Open it', url: `${ctx.config.staffUrl}/tickets/${id}` }] }], allowed_mentions: { parse: [] },
    }).catch(e => console.error('ticket channel post failed', e?.message));
  }
  return id;
}

/** Messages after `after`, with the ids of their pictures. */
export async function thread(ctx, id, after = 0) {
  const [rows, pics] = await Promise.all([
    ctx.db.all('SELECT id, ref, author_type, author_name, body, created_at FROM support_messages WHERE ticket_id=? AND id>? ORDER BY id LIMIT 500', [id, after]),
    ctx.db.all("SELECT id, message_ref FROM support_images WHERE ticket_id=? AND message_ref!='' ORDER BY created_at, rowid", [id]),
  ]);
  return rows.map(m => ({ ...m, pics: pics.filter(p => p.message_ref === m.ref).map(p => p.id) }));
}
export const formImages = (ctx, id) => ctx.db.all("SELECT id FROM support_images WHERE ticket_id=? AND message_ref='' ORDER BY created_at, rowid", [id]);
export async function imageResponse(ctx, id, imageId, headers) {
  const pic = /^[a-f0-9]{32}$/.test(imageId) && await ctx.db.one('SELECT data, mime_type FROM support_images WHERE id=? AND ticket_id=?', [imageId, id]);
  return pic ? new Response(new Uint8Array(pic.data), { headers: { ...headers, 'content-security-policy': "default-src 'none'; sandbox", 'content-type': pic.mime_type, 'content-disposition': 'inline', 'cross-origin-resource-policy': 'same-origin' } }) : null;
}

// --- Discord messages to the member ------------------------------------------------------------------------------
async function sendDms(ctx, rows) {
  for (const n of rows) {
    try {
      await ctx.discord.dm(n.user_discord_id, {
        embeds: [{ title: n.title, description: n.body, color: 0x0a9bff, footer: { text: `Ticket ${n.ticket_id}` } }],
        components: [{ type: 1, components: [{ type: 2, style: 5, label: 'Open the chat', url: `${ctx.config.siteUrl}/tickets/${n.ticket_id}` }] }], allowed_mentions: { parse: [] },
      });
      await ctx.db.exec('UPDATE support_notifications SET dm_delivered_at=? WHERE id=?', [ctx.now(), n.id]);
    } catch (e) {
      const tries = e?.code === 50007 ? DM_TRIES : Number(n.dm_attempts) + 1; // closed DMs won't open by trying again
      await ctx.db.exec('UPDATE support_notifications SET dm_attempts=? WHERE id=?', [tries, n.id]).catch(() => {});
      console.error('ticket DM failed', n.id, e?.code ?? e?.message);
    }
  }
}
const WAITING = 'SELECT * FROM support_notifications WHERE dm_delivered_at IS NULL AND read_at IS NULL AND dm_attempts<?';
/** Right after staff act. While the member has the chat open they see it there; housekeeping sends it later if they never did. */
export async function deliverDms(ctx, t) {
  if (t.user_seen_at > ctx.now() - 40) return;
  await sendDms(ctx, await ctx.db.all(`${WAITING} AND ticket_id=? ORDER BY id`, [DM_TRIES, t.id]).catch(() => []));
}
export const retryDms = async ctx => sendDms(ctx, await ctx.db.all(`${WAITING} AND created_at>? ORDER BY id LIMIT 10`, [DM_TRIES, ctx.now() - 86400]));
