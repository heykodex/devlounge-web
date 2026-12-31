/** How many people are online in the Discord server, for the box on the front page. Two numbers, never who they are. */
const FRESH = 60, USABLE = 900; // seconds: ask Discord at most once a minute, and stop showing a number that is older than 15 minutes

/** Remembered in memory instead of the database, so a busy front page costs one Discord request a minute. */
export function createOnline() {
  let last = null, triedAt = -Infinity;
  return async ctx => {
    const now = ctx.now();
    if (now - triedAt >= FRESH) {
      triedAt = now;
      try {
        const g = await ctx.discord.getCounts(ctx.config.guildId), online = g?.approximate_presence_count, members = g?.approximate_member_count;
        if (Number.isInteger(online) && Number.isInteger(members)) last = { online, members, at: now };
      } catch (e) { console.error('online count', e.message); }
    }
    const headers = { 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' };
    if (!last || now - last.at > USABLE) return Response.json({ error: 'unavailable' }, { status: 503, headers: { ...headers, 'cache-control': 'no-store' } });
    return Response.json({ online: last.online, members: last.members }, { headers: { ...headers, 'cache-control': `public, max-age=${FRESH}` } });
  };
}
