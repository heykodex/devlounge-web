/** Shared by the appeal portal (members) and the staff dashboard (moderators): ids, audit entries, notifications. */
import { directory, notifyStmt } from './staff-data.mjs';

export const CATEGORIES = {
  warn: { label: 'Warning', plural: 'Warnings', slug: 'warn' },
  mute: { label: 'Mute', plural: 'Mutes', slug: 'mute' },
  ban: { label: 'Ban', plural: 'Bans', slug: 'ban' },
};
export const STATUS_LABEL = { open: 'Open', claimed: 'Claimed', awaiting_user: 'Awaiting user', awaiting_staff: 'Awaiting staff', closed: 'Closed' };
export const STATUSES = Object.keys(STATUS_LABEL);

// No 0/O/1/I, so an ID read out loud or copied by hand is hard to get wrong. 32 symbols, so a random byte maps evenly.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const TICKET_ID = /^AP-[A-HJ-NP-Z2-9]{8}$/;
export const newTicketId = () => `AP-${[...crypto.getRandomValues(new Uint8Array(8))].map(b => ALPHABET[b & 31]).join('')}`;

export const MAX = { reason: 2000, context: 2000, message: 2000, closing: 1000, explanation: 1500, links: 5, images: 3, imageBytes: 3 * 1024 * 1024, totalBytes: 8 * 1024 * 1024 };

/** An entry in the immutable audit trail. Statement for ctx.db.batch, so it succeeds or fails with the action it records. */
export const audit = (ticketId, actorType, actor, action, detail, now) =>
  ['INSERT INTO appeal_audit_logs (ticket_id, actor_type, actor_id, actor_name, action, detail, at) VALUES (?,?,?,?,?,?,?)',
    [ticketId, actorType, actor?.id ?? null, actor?.name ?? 'DevLounge', action, detail == null ? null : JSON.stringify(detail), now]];

export const systemMessage = (ticketId, body, now) =>
  ["INSERT INTO appeal_messages (ticket_id, author_type, author_id, author_name, body, created_at) VALUES (?, 'system', NULL, 'DevLounge', ?, ?)", [ticketId, body, now]];

export const ticketLink = (ctx, id) => `${ctx.config.appealUrl}/ticket/${id}`;
export const staffTicketPath = id => `/mod/appeals/t/${id}`;

/** A portal notification for the member. The Discord DM is sent after the batch and retried by housekeeping if it fails. */
export const userNotice = (ticket, kind, title, body, key, now) =>
  ['INSERT OR IGNORE INTO appeal_notifications (user_discord_id, ticket_id, kind, title, body, dedupe_key, created_at) VALUES (?,?,?,?,?,?,?)',
    [ticket.user_discord_id, ticket.id, kind, title, body, `${kind}:${ticket.id}:${key}`, now]];

const MAX_DM_ATTEMPTS = 5;
async function sendDm(ctx, row) {
  const link = ticketLink(ctx, row.ticket_id);
  try {
    await ctx.discord.dm(row.user_discord_id, {
      embeds: [{ title: row.title, description: `${row.body}\n\nOpen your ticket: ${link}`, url: link, color: 0x0a9bff, footer: { text: `Ticket ${row.ticket_id}` } }],
      allowed_mentions: { parse: [] },
    });
    await ctx.db.exec('UPDATE appeal_notifications SET dm_delivered_at=?, dm_attempts=dm_attempts+1 WHERE id=?', [ctx.now(), row.id]);
  } catch (e) {
    // Closed DMs (50007) will not start working by retrying; anything else gets a few more tries.
    const attempts = e?.code === 50007 ? MAX_DM_ATTEMPTS : Number(row.dm_attempts) + 1;
    await ctx.db.exec('UPDATE appeal_notifications SET dm_attempts=? WHERE id=?', [attempts, row.id]).catch(() => {});
    console.error('appeal DM failed', row.id, e?.code ?? e?.message);
  }
}
/** Sends the Discord DMs for these notifications. Never throws: the portal notification is already saved. */
export async function deliverDms(ctx, ticketId) {
  const rows = await ctx.db.all('SELECT * FROM appeal_notifications WHERE ticket_id=? AND dm_delivered_at IS NULL AND dm_attempts<? ORDER BY id', [ticketId, MAX_DM_ATTEMPTS]).catch(() => []);
  for (const row of rows) await sendDm(ctx, row);
}
/** Hourly: tries again for DMs that failed, for a day. */
export async function retryDms(ctx) {
  const rows = await ctx.db.all('SELECT * FROM appeal_notifications WHERE dm_delivered_at IS NULL AND dm_attempts<? AND created_at>? ORDER BY id LIMIT 25', [MAX_DM_ATTEMPTS, ctx.now() - 86400]);
  for (const row of rows) await sendDm(ctx, row);
}

/** Staff notifications for every moderator who has opened the portal (new, unclaimed tickets). */
export async function moderatorNotices(ctx, ticket, kind, title, body, key, now, { except } = {}) {
  const people = await directory(ctx, 'moderator');
  return people.filter(p => p.user_id !== except).map(p => notifyStmt(p.user_id, kind, title, body, staffTicketPath(ticket.id), `${kind}:${ticket.id}:${key}:${p.user_id}`, now));
}
export const staffNotice = (userId, ticket, kind, title, body, key, now) => notifyStmt(userId, kind, title, body, staffTicketPath(ticket.id), `${kind}:${ticket.id}:${key}:${userId}`, now);

/** Optional heads-up in a staff channel (APPEALS_CHANNEL_ID). Contains no appeal text. */
export async function channelPing(ctx, text) {
  if (!ctx.config.appealsChannelId) return;
  await ctx.discord.send(ctx.config.appealsChannelId, { content: text, allowed_mentions: { parse: [] } }).catch(e => console.error('appeals channel post failed', e?.message));
}

/**
 * Every change to a ticket is one batch: a guarded UPDATE first (it is the lock: it only matches while the ticket is
 * still in the state the person was looking at), then inserts that only run if it matched. If it didn't, nothing was
 * written and `applied` is false.
 */
export function guard([sql, args]) {
  if (!/\) VALUES \([^()]*\)$/.test(sql)) throw new Error('guard() only wraps single-row INSERT ... VALUES statements');
  return [sql.replace(/\) VALUES \(([^()]*)\)$/, ') SELECT $1 WHERE changes()=1'), args];
}
export async function change(ctx, lock, follow = []) {
  const results = await ctx.db.batch([lock, ...follow.map(guard)]);
  return Number(results[0].rowsAffected) === 1;
}
