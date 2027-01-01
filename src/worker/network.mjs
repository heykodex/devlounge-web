/** The Network Tree: DevLounge, the servers connected to the DevLounge Network and partners that join soon, with how many members they have. */
const FRESH = 300, USABLE = 86_400; // seconds: ask every five minutes, and stop showing a list that is older than a day
const ID = /^\d{15,21}$/, ICON = /^(?:a_)?[0-9a-f]{32}$/;
const server = g => ({ name: String(g.name).slice(0, 100), members: g.members, icon: ID.test(g.id ?? '') && ICON.test(g.icon ?? '') ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.webp?size=128` : null, invite: /^[\w-]{2,40}$/.test(g.invite ?? '') ? `https://discord.gg/${g.invite}` : null, soon: g.soon === true });

/** Remembered in memory, like the online count, so a busy page costs one request every five minutes. */
export function createNetwork() {
  let home = null, servers = { list: [], at: -Infinity }, triedAt = -Infinity;
  async function countHome(ctx) {
    const g = await ctx.discord.getCounts(ctx.config.guildId);
    if (Number.isInteger(g?.approximate_member_count)) home = { members: g.approximate_member_count, at: ctx.now() };
  }
  async function askNetwork(ctx) {
    if (!ctx.config.networkUrl) return;
    const res = await ctx.fetch(`${ctx.config.networkUrl}/servers`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`the Network answered ${res.status}`);
    const all = (await res.json()).servers;
    // DevLounge itself is the top of the tree, so it isn't one of the branches.
    servers = { at: ctx.now(), list: all.filter(s => s.id !== ctx.config.guildId && s.name && Number.isInteger(s.members)).map(server).sort((a, b) => a.soon - b.soon || b.members - a.members) };
  }
  return async ctx => {
    const now = ctx.now();
    if (now - triedAt >= FRESH) {
      triedAt = now;
      await Promise.all([countHome, askNetwork].map(job => job(ctx).catch(e => console.error('network tree', e.message))));
    }
    const body = { members: home && now - home.at <= USABLE ? home.members : null, servers: now - servers.at <= USABLE ? servers.list : [] };
    return Response.json(body, { headers: { 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex', 'cache-control': 'public, max-age=60' } });
  };
}
