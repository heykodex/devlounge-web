/**
 * Announcements sent as direct messages. Each one is a staff notification of the kind 'announcement-dm' that still has to be
 * delivered. The first few go out right away and the rest every minute, because one run may only make 50 requests.
 */
import { memberRooms, principalFrom, roomOf } from './staff-permissions.mjs';
import { resolveStaff } from './staff-identity.mjs';
import { teamsOf } from './staff-data.mjs';

export const DM_KIND = 'announcement-dm', FIRST = 7;
const EACH = 10, TOGETHER = 5, GIVE_UP = 3600; // people a run, people at once, and seconds until an unsent message is too old

/** Is this person still who the announcement is for? The list is from their last visit, and they may have left the team since. */
async function stillIn(ctx, userId, room) {
  const member = await ctx.discord.getMember(ctx.config.guildId, userId);
  if (!member) return false;
  const identity = resolveStaff(member.roles ?? [], ctx.staff, roomOf(room)?.team === 'support' ? await teamsOf(ctx, userId, member.roles) : []);
  return identity.authorized && memberRooms(principalFrom(identity, { id: userId })).includes(`room:${room}`);
}

export async function sendDms(ctx, limit = EACH) {
  const now = ctx.now();
  // Marked as delivered before it is sent, so two runs at once never message someone twice.
  const { rows } = await ctx.db.exec(`UPDATE staff_notifications SET delivered_discord_at=? WHERE id IN
    (SELECT id FROM staff_notifications WHERE kind=? AND delivered_discord_at IS NULL AND created_at>? ORDER BY id LIMIT ?) RETURNING id, user_id, title, body, link`, [now, DM_KIND, now - GIVE_UP, limit]);
  const again = [];
  const send = async n => {
    const room = n.link.match(/^\/team\/([a-z-]+)\//)?.[1], a = n.link.match(/#a(\d+)$/)?.[1];
    try {
      if (!(await stillIn(ctx, n.user_id, room))) return;
      await ctx.discord.dm(n.user_id, {
        embeds: [{ title: n.title.slice(0, 256), description: n.body, color: 0x0a9bff, footer: { text: 'DevLounge staff announcement' } }],
        components: [{ type: 1, components: [{ type: 2, style: 5, label: 'Open it', url: `${ctx.config.staffUrl}${n.link}` }] }], allowed_mentions: { parse: [] },
      });
    } catch (e) {
      console.error('announcement DM', a, e.message);
      if (e.status === 429 || e.status >= 500 || !e.status) again.push(n.id); // Discord had a problem. Closed DMs are final.
    }
  };
  for (let i = 0; i < rows.length; i += TOGETHER) await Promise.all(rows.slice(i, i + TOGETHER).map(send));
  if (again.length) await ctx.db.exec('UPDATE staff_notifications SET delivered_discord_at=NULL WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(again)]);
}

/** Every minute. Looks at the newest announcement first, so a quiet day costs one small query a minute. */
export async function sendWaitingDms(ctx) {
  const last = await ctx.db.one('SELECT created_at FROM staff_announcements ORDER BY id DESC LIMIT 1');
  if (last && last.created_at > ctx.now() - GIVE_UP) await sendDms(ctx);
}
