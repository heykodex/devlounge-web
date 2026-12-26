/** GIFs in the staff chats: a picker that searches Klipy, and links from Tenor, Giphy or Klipy that become the picture itself. */
import { PAGE_HEADERS } from './staff-kit.mjs';

const MEDIA = /^https:\/\/((media\d?|c)\.tenor\.com|(media\d?|i)\.giphy\.com|static\d?\.klipy\.com)\/[\w./%-]+\.(gif|webp)$/i;
export const GIF_HOSTS = 'https://*.tenor.com https://*.giphy.com https://*.klipy.com'; // for the page's security policy
const media = value => { try { const u = new URL(value); u.search = u.hash = ''; return MEDIA.test(u.href) && u.href.length <= 300 ? u.href : null; } catch { return null; } };
const options = () => ({ redirect: 'manual', signal: AbortSignal.timeout(4000) });

/** The picture behind a link, or null. Only these sites are ever asked. */
async function resolve(ctx, link) {
  if (media(link)) return media(link);
  const u = new URL(link), host = u.hostname.replace(/^www\./, '');
  if (u.port || u.username) return null;
  const giphy = host === 'giphy.com' && u.pathname.match(/^\/(?:gifs|stickers)\/(?:[\w%-]*-)?([A-Za-z0-9]{8,40})\/?$/);
  if (giphy) return `https://media.giphy.com/media/${giphy[1]}/giphy.gif`;
  const tenor = host === 'tenor.com' && u.pathname.match(/^(?:\/[a-zA-Z-]{2,6})?(\/view\/[\w%-]+-\d+)(?:\.gif)?\/?$/);
  return tenor ? media((await ctx.fetch(`https://tenor.com${tenor[1]}.gif`, options())).headers.get('location')) : null;
}
/** Takes the first GIF link out of a message. A link that doesn't work stays in the text. */
export async function takeGif(ctx, body) {
  const link = body.match(/https:\/\/(?:[\w-]+\.)?(?:tenor|giphy|klipy)\.com\/[^\s<>]+/i)?.[0];
  const gif = link && await resolve(ctx, link).catch(e => { console.error('gif', e.message); return null; });
  return gif ? { gif, body: body.replace(link, '').trim() } : { gif: null, body };
}

// --- The picker ----------------------------------------------------------------------------------------------------
const KEEP = 600, kept = new Map(); // answers are reused for ten minutes, because a test key only gets 100 an hour
async function klipy(ctx, what, params) {
  const id = `${what}?${new URLSearchParams(params)}`, have = kept.get(id);
  if (have && ctx.now() - have.at < KEEP) return have.data;
  // Klipy speaks the same language as the old Tenor API here. The key only ever goes from this server to Klipy.
  const res = await ctx.fetch(`https://api.klipy.com/v2/${what}?${new URLSearchParams({ ...params, contentfilter: 'high', key: ctx.config.klipyKey })}`, options());
  if (!res.ok) throw new Error(`Klipy ${res.status}`);
  const data = await res.json();
  if (kept.size > 100) kept.delete(kept.keys().next().value);
  kept.set(id, { at: ctx.now(), data });
  return data;
}
function gifOf(r) {
  const f = r.media_formats ?? {}, full = media((f.mediumgif ?? f.gif ?? f.tinygif)?.url), small = f.tinygif ?? f.nanogif ?? f.gif;
  return full && media(small?.url) ? { url: full, small: media(small.url), w: Number(small.dims?.[0]) || 1, h: Number(small.dims?.[1]) || 1, alt: String(r.content_description || r.title || 'GIF').slice(0, 100) } : null;
}
async function search(c) {
  const answer = (body, status = 200) => Response.json(body, { status, headers: PAGE_HEADERS });
  if (!c.ctx.config.klipyKey) return answer({ off: true });
  const q = (c.url.searchParams.get('q') ?? '').trim().slice(0, 50), trending = c.url.searchParams.get('trending') === '1';
  try {
    if (q || trending) return answer({ gifs: ((await klipy(c.ctx, q ? 'search' : 'featured', { ...(q && { q: q.toLowerCase() }), limit: 30 })).results ?? []).map(gifOf).filter(Boolean) });
    const tags = (await klipy(c.ctx, 'categories', {})).tags ?? [];
    return answer({ topics: tags.map(t => ({ name: String(t.searchterm ?? t.name ?? '').replace(/^#/, '').slice(0, 40), image: media(t.image) })).filter(t => t.name).slice(0, 30) });
  } catch (e) { console.error('gif search', e.message); return answer({ error: 'GIFs aren’t loading right now. Try again in a minute.' }, 502); }
}
export const routes = [['GET', '/api/gifs', {}, search]];
