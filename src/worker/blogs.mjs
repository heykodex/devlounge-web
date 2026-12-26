/** The public blog: only posts a Senior or Head Event Team member approved. Drafts and denied posts are never reachable. */
import { esc, page, forSearch, notFound, SECURITY_HEADERS, avatarUrl } from './web.mjs';
import { renderMarkdown } from './markdown.mjs';

const day = ts => new Date(ts * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** Same pages as the rest of the site, but publicly readable and allowed to show the author's https images. */
async function shown(ctx, path, title, content) {
  const res = await forSearch(ctx, await page(ctx, title, content), path);
  const headers = new Headers(res.headers);
  headers.set('content-security-policy', SECURITY_HEADERS['content-security-policy'].replace("img-src 'self' data: https://cdn.discordapp.com", "img-src 'self' data: https:"));
  headers.set('cache-control', 'public, max-age=60');
  return new Response(res.body, { status: res.status, headers });
}

export async function blogIndex(ctx) {
  const posts = await ctx.db.all("SELECT slug, title, author_name, published_at, cover_url FROM blog_posts WHERE status='published' ORDER BY published_at DESC, id DESC LIMIT 100");
  return shown(ctx, '/blogs', 'Blog', `<h1>Blog</h1>${posts.length ? `<ul class="blog-list">${posts.map(b => `<li><a href="/blogs/${esc(b.slug)}">${b.cover_url ? `<img src="${esc(b.cover_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<span><strong>${esc(b.title)}</strong><small>By ${esc(b.author_name)} · ${day(b.published_at)}</small></span></a></li>`).join('')}</ul>`
    : '<p class="lede">No posts yet. Check back soon.</p>'}`);
}

export async function blogPost(ctx, slug) {
  const b = /^[a-z0-9-]{1,80}$/.test(slug) ? await ctx.db.one("SELECT * FROM blog_posts WHERE slug=? AND status='published'", [slug]) : null;
  if (!b) return notFound(ctx);
  return shown(ctx, `/blogs/${b.slug}`, b.title, `<article class="post"><p><a href="/blogs">← Blog</a></p><h1>${esc(b.title)}</h1><p class="byline">By ${esc(b.author_name)} · ${day(b.published_at)}</p>
    ${b.cover_url ? `<img class="cover" src="${esc(b.cover_url)}" alt="" referrerpolicy="no-referrer">` : ''}<div class="prose">${renderMarkdown(b.content)}</div></article>`);
}
