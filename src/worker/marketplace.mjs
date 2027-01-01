/**
 * The public Marketplace: browse approved listings, post a Looking For Developers or For Hire listing, apply for a skill role,
 * and follow your own submissions. Everything a visitor sends is validated here; nothing from the form is trusted for
 * identity, skill tiers or status.
 */
import { cookie, cookies, currentSession, redirect } from './auth.mjs';
import { fromOwnSite, UserError } from './util.mjs';
import * as web from './web.mjs';
import { esc, stamp, avatarUrl, mascot } from './web.mjs';
import {
  SKILLS, TIERS, TYPES, METHODS, PAY_TYPES, AI_USAGE, STATUS_LABEL, LIMITS, ID, CATEGORY, categoryLabel, skillLabel,
  text, parseAmount, money, methodLabel, payLabel, oneOf, links, cleanLink, isYoutube, images, mediaStmts, dedupeHash, newId,
  postPosition, appPosition, audit, userNotice, staffNotice, marketStaff, deliverDms, pingStaff, verifiedSkills, skillList, heldTiers, removePost, listingUrl,
} from './marketplace-data.mjs';
import { rulesHtml } from './market-rules.mjs';

const FLASH = '__Host-dl_mk', BASE = '/marketplace', PAGE = 12;
const flashOf = request => { try { const f = JSON.parse(decodeURIComponent(cookies(request)[FLASH] ?? '')); return f?.m ? { t: f.t === 'err' ? 'err' : 'ok', m: String(f.m).slice(0, 300) } : null; } catch { return null; } };
export const go = (location, message, kind = 'ok') => redirect(location, message ? [cookie(FLASH, encodeURIComponent(JSON.stringify({ t: kind, m: message })), 60)] : []);
export const like = q => `%${q.replace(/[\\%_]/g, c => `\\${c}`)}%`;
const day = ts => new Date(ts * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// --- Page frame --------------------------------------------------------------------------------------------------
export async function show(ctx, request, session, title, body, status = 200, area = 'Marketplace') {
  const site = { ...ctx, shell: async () => (await ctx.shell()).replace('</head>', '<link rel="stylesheet" href="/marketplace.css">\n</head>').replace('class="app-main wrap"', 'class="app-main wrap mk-main"') };
  const flash = flashOf(request);
  const bar = `<nav class="mk-nav" aria-label="Marketplace"><a href="${BASE}">Browse</a><a href="${BASE}/new">Post a listing</a><a href="/portfolios">Portfolios</a><a href="/portfolios/matches">Find a match</a><a href="${BASE}/skill">Skill roles</a><a href="${BASE}/rules">Rules</a><a href="${BASE}/mine">${session ? 'My listings' : 'Sign in'}</a></nav>`;
  const note = flash ? `<p class="mk-flash is-${flash.t}" role="${flash.t === 'err' ? 'alert' : 'status'}">${esc(flash.m)}</p>` : '';
  const res = await web.page(site, title === area ? title : `${title} | ${area}`, `<div class="mk">${bar}${note}${body}</div>`, { status, session });
  if (flash) res.headers.append('set-cookie', cookie(FLASH, '', 0));
  return res;
}
export const needLogin = path => redirect(`/signup?return=${encodeURIComponent(path)}`);
export const csrfField = s => `<input type="hidden" name="csrf" value="${esc(s.csrf_token)}">`;
export const pill = (label, tone = '') => `<span class="mk-pill${tone ? ` is-${tone}` : ''}">${esc(label)}</span>`;
const TONE = { queued: 'warn', reviewing: 'blue', approved: 'ok', rejected: 'bad', removed: '' };
const statusPill = status => pill(STATUS_LABEL[status] ?? status, TONE[status]);
export const opt = (list, chosen) => list.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(chosen ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('');
const catOptions = chosen => opt(SKILLS.map(s => [s.slug, s.label]), chosen);
const methodOptions = chosen => opt(Object.entries(METHODS), chosen);
const payTypeOptions = chosen => opt(Object.entries(PAY_TYPES).map(([k, v]) => [k, v[0]]), chosen);
export const empty = (title, text, action = '', pal = '') => `<div class="mk-empty">${pal}<h2>${esc(title)}</h2><p>${esc(text)}</p>${action}</div>`;
const safeUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : '#'; } catch { return '#'; } };
export const extLink = (u, label) => `<a href="${esc(safeUrl(u))}" target="_blank" rel="noopener noreferrer nofollow ugc">${esc(label)}</a>`;

// --- Browse ------------------------------------------------------------------------------------------------------
const SORTS = { new: ['Newest first', 'p.reviewed_at DESC, p.id'], old: ['Oldest first', 'p.reviewed_at ASC, p.id'], high: ['Highest pay', 'p.amount_hundredths DESC, p.id'], low: ['Lowest pay', 'p.amount_hundredths ASC, p.id'] };

function card(p, thumb) {
  const skills = JSON.parse(p.skills_json || '[]'), badges = JSON.parse(p.badges_json || '[]');
  return `<article class="mk-card">
    ${thumb ? `<a class="mk-thumb" href="${BASE}/p/${p.id}" tabindex="-1" aria-hidden="true"><img src="${BASE}/media/${thumb}" alt="" loading="lazy" width="480" height="270"></a>` : ''}
    <div class="mk-card-body">
      <p class="mk-tags">${pill(TYPES[p.type].short, p.type === 'FH' ? 'blue' : 'ok')}${pill(categoryLabel(p.category))}</p>
      <h3><a href="${BASE}/p/${p.id}">${esc(p.title)}</a></h3>
      <p class="mk-snip">${esc(p.description.length > 160 ? `${p.description.slice(0, 159)}…` : p.description)}</p>
      <p class="mk-price">${esc(money(p.amount_hundredths, p.payment_method))} <span>${esc(payLabel(p).split(':')[0])}</span></p>
      ${badges.length || skills.length ? `<p class="mk-skills">${badges.map(b => pill(b, 'ok')).join('')}${skills.map(s => pill(s, 'blue')).join('')}</p>` : ''}
      <p class="mk-by">${esc(p.user_username)} · ${esc(day(p.reviewed_at))}</p>
    </div></article>`;
}

export function pager(url, page, total) {
  const last = Math.max(1, Math.ceil(total / PAGE));
  if (last < 2) return '';
  const at = n => { const u = new URL(url); u.searchParams.set('page', n); return `${u.pathname}${u.search}`; };
  return `<nav class="mk-pager" aria-label="Pages">${page > 1 ? `<a href="${at(page - 1)}">Previous</a>` : '<span></span>'}<span>Page ${page} of ${last}</span>${page < last ? `<a href="${at(page + 1)}">Next</a>` : '<span></span>'}</nav>`;
}

async function browse(ctx, request, url, session) {
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
  const type = Object.hasOwn(TYPES, url.searchParams.get('type')) ? url.searchParams.get('type') : '';
  const category = CATEGORY[url.searchParams.get('category')] ? url.searchParams.get('category') : '';
  const method = Object.hasOwn(METHODS, url.searchParams.get('method')) ? url.searchParams.get('method') : '';
  const payType = Object.hasOwn(PAY_TYPES, url.searchParams.get('pay')) ? url.searchParams.get('pay') : '';
  const sort = Object.hasOwn(SORTS, url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'new';
  const page = Math.min(500, Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1));
  const where = ["p.status='approved'"], args = [];
  if (type) { where.push('p.type=?'); args.push(type); }
  if (category) { where.push('p.category=?'); args.push(category); }
  if (method) { where.push('p.payment_method=?'); args.push(method); }
  if (payType) { where.push('p.payment_type=?'); args.push(payType); }
  if (q) { where.push("(p.title LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\')"); args.push(like(q), like(q)); }
  const sql = where.join(' AND ');
  const [count, rows] = await Promise.all([
    ctx.db.one(`SELECT COUNT(*) n FROM marketplace_posts p WHERE ${sql}`, args),
    ctx.db.all(`SELECT p.id, p.type, p.category, p.user_username, p.title, p.description, p.amount_hundredths, p.payment_method, p.payment_type, p.skills_json, p.badges_json, p.reviewed_at,
      (SELECT m.id FROM marketplace_post_media m WHERE m.post_id=p.id AND m.kind='image' ORDER BY m.created_at, m.id LIMIT 1) thumb
      FROM marketplace_posts p WHERE ${sql} ORDER BY ${SORTS[sort][1]} LIMIT ? OFFSET ?`, [...args, PAGE, (page - 1) * PAGE]),
  ]);
  const total = Number(count.n), filtered = !!(q || type || category || method || payType);
  const body = `
    <header class="mk-hero">
      <h1>Marketplace</h1>
      <p>Hire Roblox developers, or get hired. Every listing is checked by DevLounge staff before anyone sees it.</p>
      <p class="mk-actions"><a class="mk-btn" href="${BASE}/new">Post a listing</a><a class="mk-btn is-quiet" href="${BASE}/skill">Get a skill role</a></p>
    </header>
    <section class="mk-kinds" aria-label="Listing types">
      <a href="${BASE}?type=LFD"><h2>Looking For Developers</h2><p>You need someone for a project. Say what you need and what you’ll pay.</p></a>
      <a href="${BASE}?type=FH"><h2>For Hire</h2><p>You’re a developer. Show your past work and your verified skill roles.</p></a>
    </section>
    <form class="mk-filters" method="get" action="${BASE}">
      <label>Search<input type="search" name="q" value="${esc(q)}" maxlength="80" placeholder="Title or description"></label>
      <label>Type<select name="type"><option value="">All</option>${opt(Object.entries(TYPES).map(([k, v]) => [k, v.name]), type)}</select></label>
      <label>Category<select name="category"><option value="">All</option>${catOptions(category)}</select></label>
      <label>Payment method<select name="method"><option value="">Any</option>${methodOptions(method)}</select></label>
      <label>Payment type<select name="pay"><option value="">Any</option>${payTypeOptions(payType)}</select></label>
      <label>Sort<select name="sort">${opt(Object.entries(SORTS).map(([k, v]) => [k, v[0]]), sort)}</select></label>
      <button class="mk-btn" type="submit">Search</button>${filtered ? `<a class="mk-btn is-quiet" href="${BASE}">Clear</a>` : ''}
    </form>
    <p class="mk-count" aria-live="polite">${total.toLocaleString('en-GB')} listing${total === 1 ? '' : 's'}. Amounts in different currencies aren’t converted.</p>
    ${rows.length ? `<div class="mk-grid">${rows.map(r => card(r, r.thumb)).join('')}</div>${pager(url, page, total)}`
      : empty(filtered ? 'Nothing matches' : 'No listings yet', filtered ? 'Try fewer filters or a different search.' : 'Approved listings show up here. Be the first to post one.', filtered ? `<p><a class="mk-btn is-quiet" href="${BASE}">Clear filters</a></p>` : `<p><a class="mk-btn" href="${BASE}/new">Post a listing</a></p>`, mascot('think'))}
    <section class="mk-info">
      <h2>Skill roles</h2>
      <p>For Hire listings show the skill roles a developer holds in the DevLounge Discord. They’re granted by staff after a review of real work, in three tiers: ${TIERS.join(', ')}. Nobody can type their own.</p>
      <p><a href="${BASE}/skill">How skill roles work</a></p>
    </section>`;
  return show(ctx, request, session, 'Browse', body);
}

// --- A listing ---------------------------------------------------------------------------------------------------
async function listing(ctx, request, session, id) {
  if (!ID.test(id) || !id.startsWith('MK-')) return web.notFound(ctx);
  const p = await ctx.db.one("SELECT * FROM marketplace_posts WHERE id=? AND status='approved'", [id]);
  if (!p) return web.notFound(ctx);
  const media = await ctx.db.all('SELECT id, kind, url FROM marketplace_post_media WHERE post_id=? ORDER BY created_at, id', [id]);
  const folio = await ctx.db.one("SELECT p.id FROM portfolios p WHERE p.user_discord_id=? AND p.hidden_at IS NULL AND EXISTS (SELECT 1 FROM portfolio_projects x WHERE x.portfolio_id=p.id AND x.status='approved')", [p.user_discord_id]);
  const pics = media.filter(m => m.kind === 'image'), refs = media.filter(m => m.kind === 'link'), skills = JSON.parse(p.skills_json || '[]'), badges = JSON.parse(p.badges_json || '[]'), fh = p.type === 'FH';
  const body = `
    <article class="mk-listing">
      <p class="mk-tags">${pill(TYPES[p.type].name, fh ? 'blue' : 'ok')}${pill(categoryLabel(p.category))}</p>
      <h1>${esc(p.title)}</h1>
      <p class="mk-by">Posted by ${esc(p.user_username)} · ${esc(day(p.reviewed_at))} · ${esc(p.id)}</p>
      <div class="mk-cols">
        <div>
          ${pics.length ? `<div class="mk-gallery">${pics.map(m => `<a href="${BASE}/media/${m.id}"><img src="${BASE}/media/${m.id}" alt="" loading="lazy"></a>`).join('')}</div>` : ''}
          <p class="mk-body">${esc(p.description)}</p>
          ${refs.length ? `<h2>${fh ? 'Past work' : 'References'}</h2><ul class="mk-links">${refs.map((m, i) => `<li>${extLink(m.url, `${fh ? 'Past work' : 'Reference'} ${i + 1}`)} <small>${esc(new URL(m.url).hostname)}</small></li>`).join('')}</ul>` : ''}
        </div>
        <aside class="mk-side">
          <dl class="mk-facts">
            <div><dt>Payment</dt><dd>${esc(money(p.amount_hundredths, p.payment_method))}</dd></div>
            <div><dt>Payment method</dt><dd>${esc(methodLabel(p))}</dd></div>
            <div><dt>Payment type</dt><dd>${esc(payLabel(p))}</dd></div>
            <div><dt>Category</dt><dd>${esc(categoryLabel(p.category))}</dd></div>
            ${badges.length ? `<div><dt>Badges</dt><dd>${badges.map(b => pill(b, 'ok')).join(' ')}</dd></div>` : ''}
            ${skills.length ? `<div><dt>Verified skills</dt><dd>${skills.map(s => pill(s, 'blue')).join(' ')}</dd></div>` : ''}
            <div><dt>Contact on Discord</dt><dd>${esc(p.user_username)}</dd></div>${folio ? `<div><dt>Portfolio</dt><dd><a href="/portfolios/${folio.id}">See their work</a></dd></div>` : ''}
          </dl>
          <p class="mk-fine">Agree the details before any payment, and don’t pay outside what you’ve agreed. DevLounge doesn’t hold funds.</p>
          ${session ? `<details class="mk-report"><summary class="mk-btn is-quiet">Report this listing</summary>
            <form method="post" action="${BASE}/p/${p.id}/report">${csrfField(session)}<label>What’s wrong with it?<textarea name="reason" required minlength="${LIMITS.reason[0]}" maxlength="${LIMITS.reason[1]}"></textarea></label><button class="mk-btn is-danger">Send report</button></form></details>` : `<p><a href="/signup?return=${encodeURIComponent(`${BASE}/p/${p.id}`)}">Sign in</a> to report a listing.</p>`}
        </aside>
      </div>
    </article>`;
  return show(ctx, request, session, p.title, body);
}

async function report(ctx, request, session, id) {
  const form = await post(ctx, request, session);
  if (form instanceof Response) return form;
  const p = ID.test(id) && await ctx.db.one("SELECT id, user_discord_id FROM marketplace_posts WHERE id=? AND status='approved'", [id]);
  if (!p) return web.notFound(ctx);
  try {
    const reason = text(form, 'reason', 'The reason', LIMITS.reason);
    if (p.user_discord_id === session.discord_id) throw new UserError('You can’t report your own listing. You can take it down from My listings.');
    const now = ctx.now();
    const res = await ctx.db.exec('INSERT OR IGNORE INTO marketplace_reports (post_id, reporter_discord_id, reason, created_at) VALUES (?,?,?,?)', [id, session.discord_id, reason, now]);
    if (Number(res.rowsAffected) === 1) {
      await ctx.db.batch([audit(id, 'user', { id: session.discord_id, name: session.username }, 'post.reported', { reason }, now)]);
      await notifyStaff(ctx, id, 'report', 'Listing reported', `${id} was reported.`, `/market/reports`, `r:${session.discord_id}`);
    }
    return go(`${BASE}/p/${id}`, 'Thanks. Staff will look at this listing.');
  } catch (e) { if (e instanceof UserError) return go(`${BASE}/p/${id}`, e.message, 'err'); throw e; }
}

/** Tells Marketplace Staff in their dashboard, and in the staff channel when one is set. */
export async function notifyStaff(ctx, ref, kind, title, body, link, key) {
  const now = ctx.now();
  const ids = await marketStaff(ctx);
  if (ids.length) await ctx.db.batch(ids.map(id => staffNotice(id, ref, kind, title, body, link, key, now))).catch(e => console.error('staff notice failed', e.message));
  await pingStaff(ctx, `${title}: ${body}`);
}

// --- Media -------------------------------------------------------------------------------------------------------
async function media(ctx, session, id) {
  if (!/^[a-f0-9]{32}$/.test(id)) return web.notFound(ctx);
  const m = await ctx.db.one(`SELECT m.mime_type, m.data, p.status, p.user_discord_id FROM marketplace_post_media m JOIN marketplace_posts p ON p.id=m.post_id WHERE m.id=? AND m.kind='image'`, [id]);
  // Pictures are public only once the listing is. Before that, only the person who posted it can see them.
  if (!m || !m.data || !(m.status === 'approved' || (session && session.discord_id === m.user_discord_id))) return web.notFound(ctx);
  return new Response(m.data, { headers: { 'content-type': m.mime_type, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': m.status === 'approved' ? 'public, max-age=600' : 'private, no-store', 'cross-origin-resource-policy': 'cross-origin' } });
}

// --- Posting -----------------------------------------------------------------------------------------------------
/** Every POST: our own site, a signed-in member, a matching CSRF token. Returns the form, or the response to send back. */
export async function post(ctx, request, session) {
  if (!fromOwnSite(request, ctx.config.siteUrl)) return new Response('Forbidden', { status: 403, headers: web.SECURITY_HEADERS });
  if (!session) return needLogin(new URL(request.url).pathname);
  if (Number(request.headers.get('content-length') ?? 0) > 30 * 1048576) return new Response('Too large', { status: 413, headers: web.SECURITY_HEADERS });
  let form;
  try { form = await request.formData(); } catch { return new Response('Bad request', { status: 400, headers: web.SECURITY_HEADERS }); }
  if (form.get('csrf') !== session.csrf_token) return new Response('Forbidden', { status: 403, headers: web.SECURITY_HEADERS });
  return form;
}

function chooser(ctx, request, session) {
  const body = `<header class="mk-hero"><h1>Post a listing</h1><p>Pick the kind of listing. Staff review it before it goes live.</p></header>
    <section class="mk-kinds">
      <a href="${BASE}/new/lfd"><h2>Looking For Developers</h2><p>${esc(TYPES.LFD.blurb)} You’ll describe the work, the pay and the kind of developer you need.</p></a>
      <a href="${BASE}/new/fh"><h2>For Hire</h2><p>${esc(TYPES.FH.blurb)} You’ll add examples of your past work. Your verified skill roles are added for you.</p></a>
    </section>`;
  return show(ctx, request, session, 'Post a listing', body);
}

const FIELD_HELP = { amount: 'Greater than zero. Robux amounts are whole numbers; other amounts are in US dollars.' };
function postForm(session, type, v = {}) {
  const fh = type === 'FH';
  return `<header class="mk-hero"><h1>${esc(TYPES[type].name)}</h1><p>${fh ? 'Show what you can do. Staff check each listing before it’s published.' : 'Describe the work clearly. Staff check each listing before it’s published.'}</p></header>
  <form class="mk-form" method="post" action="${BASE}/new/${type.toLowerCase()}" enctype="multipart/form-data">
    ${csrfField(session)}
    <label>Title<input name="title" required minlength="${LIMITS.title[0]}" maxlength="${LIMITS.title[1]}" value="${esc(v.title)}"></label>
    <label>Description<textarea name="description" required minlength="${LIMITS.description[0]}" maxlength="${LIMITS.description[1]}" rows="8">${esc(v.description)}</textarea><small>${fh ? 'What you build, how you work and what you’re looking for.' : 'What you’re building, what you need done and when.'}</small></label>
    <label>Developer category<select name="category" required>${catOptions(v.category)}</select></label>
    <div class="mk-row">
      <label>Payment amount<input name="amount" type="number" inputmode="decimal" min="0.01" step="0.01" required value="${esc(v.amount)}"><small>${FIELD_HELP.amount}</small></label>
      <label>Payment method<select name="method" required>${methodOptions(v.method)}</select></label>
      <label>Payment type<select name="pay" required>${payTypeOptions(v.pay)}</select></label>
    </div>
    <label>${fh ? 'Past work images' : 'Reference images (optional)'}<input type="file" name="images" accept="image/png,image/jpeg,image/webp,image/gif" multiple${fh ? ' required' : ''}><small>${fh ? `Add at least one. Up to ${LIMITS.images} images, ${LIMITS.imageBytes / 1048576} MB each.` : `Up to ${LIMITS.images} images, ${LIMITS.imageBytes / 1048576} MB each.`} PNG, JPEG, WebP or GIF.</small></label>
    <label>${fh ? 'Past work links (optional)' : 'Reference links (optional)'}<textarea name="links" rows="3" maxlength="2000" placeholder="https://">${esc(v.links)}</textarea><small>One link per line, up to ${LIMITS.links}. Links must start with https://</small></label>
    ${fh ? '<p class="mk-fine">Your verified skill roles are read from Discord when you submit. You can’t add or change them here.</p>' : ''}
    <p class="mk-fine">By posting, you agree to the <a href="${BASE}/rules">Market Rules</a>.</p>
    <button class="mk-btn" type="submit">Submit for review</button>
  </form>`;
}

async function postFormPage(ctx, request, session, type, path) {
  if (!session) return needLogin(path);
  return show(ctx, request, session, TYPES[type].name, postForm(session, type, Object.fromEntries(new URL(request.url).searchParams)));
}

/** The same limits for the form and for listings typed in Discord. */
export async function checkLimits(ctx, userId, type) {
  const [recent, waiting] = await Promise.all([
    ctx.db.one('SELECT COUNT(*) n FROM marketplace_posts WHERE user_discord_id=? AND created_at>?', [userId, ctx.now() - 86400]),
    ctx.db.one("SELECT COUNT(*) n FROM marketplace_posts WHERE user_discord_id=? AND type=? AND status IN ('queued','reviewing')", [userId, type]),
  ]);
  if (Number(recent.n) >= 6) throw new UserError('You’ve submitted 6 listings in the last day. Try again tomorrow.');
  if (Number(waiting.n) >= 3) throw new UserError(`You already have 3 ${TYPES[type].short} listings waiting for review. Wait for a decision first.`);
}

async function submitListing(ctx, request, session, type) {
  const form = await post(ctx, request, session);
  if (form instanceof Response) return form;
  const here = `${BASE}/new/${type.toLowerCase()}`;
  const keep = Object.fromEntries(['title', 'description', 'category', 'amount', 'method', 'pay', 'links'].map(k => [k, String(form.get(k) ?? '').slice(0, 2000)]));
  const fail = message => show(ctx, request, session, TYPES[type].name, `<p class="mk-flash is-err" role="alert">${esc(message)}</p>${postForm(session, type, keep)}`, 400);
  try {
    const title = text(form, 'title', 'The title', LIMITS.title), description = text(form, 'description', 'The description', LIMITS.description);
    const category = oneOf(form, 'category', CATEGORY, 'category'), method = oneOf(form, 'method', METHODS, 'payment method'), payType = oneOf(form, 'pay', PAY_TYPES, 'payment type');
    const amount = parseAmount(form.get('amount'), method), refs = links(form, 'links', LIMITS.links), pics = await images(form, 'images', LIMITS.images);
    if (type === 'FH' && !pics.length) throw new UserError('Add at least one image of your past work.');
    const { member, tiers, badges } = await verifiedSkills(ctx, session.discord_id);
    if (!member) throw new UserError('Join the DevLounge Discord server before posting. Your listing is posted there too.');
    await checkLimits(ctx, session.discord_id, type);
    const now = ctx.now();
    const id = newId('MK'), hash = await dedupeHash(type, title, description);
    const skills = type === 'FH' ? skillList(tiers) : [];
    try {
      await ctx.db.batch([
        [`INSERT INTO marketplace_posts (id, type, category, user_discord_id, user_username, title, description, amount_hundredths, payment_method, payment_type, skills_json, badges_json, dedupe_hash, status, created_at, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'queued',?,?)`, [id, type, category, session.discord_id, session.username, title, description, amount, method, payType, JSON.stringify(skills), JSON.stringify(type === 'FH' ? badges : []), hash, now, now]],
        ...mediaStmts('marketplace_post_media', 'post_id', id, refs, pics, now),
        audit(id, 'user', { id: session.discord_id, name: session.username }, 'post.submitted', { type, category }, now),
      ]);
    } catch (e) {
      if (/UNIQUE/i.test(e?.message ?? '')) throw new UserError('You already have this listing waiting for review or live.');
      throw e;
    }
    const row = await ctx.db.one('SELECT * FROM marketplace_posts WHERE id=?', [id]);
    const position = await postPosition(ctx, row);
    await ctx.db.batch([
      userNotice(session.discord_id, id, 'post.received', `${TYPES[type].name} listing received`, `Your listing “${title}” is in the ${TYPES[type].short} queue at position ${position}. ID: ${id}.`, '/marketplace/mine', 'received', now),
    ]);
    await notifyStaff(ctx, id, 'post.new', `New ${TYPES[type].short} listing`, `${id}: ${title}`, `/market/${type.toLowerCase()}/${id}`, 'new');
    await deliverDms(ctx, id).catch(() => {});
    return go(`${BASE}/mine`, `Listing ${id} submitted. You’re number ${position} in the ${TYPES[type].short} queue.`);
  } catch (e) { if (e instanceof UserError) return fail(e.message); throw e; }
}

// --- My listings -------------------------------------------------------------------------------------------------
async function mine(ctx, request, session, path) {
  if (!session) return needLogin(path);
  const me = session.discord_id;
  const [posts, apps, notices] = await Promise.all([
    ctx.db.all('SELECT * FROM marketplace_posts WHERE user_discord_id=? ORDER BY created_at DESC, id LIMIT 50', [me]),
    ctx.db.all('SELECT * FROM skill_applications WHERE user_discord_id=? ORDER BY created_at DESC, id LIMIT 50', [me]),
    ctx.db.all('SELECT * FROM marketplace_notifications WHERE user_discord_id=? ORDER BY id DESC LIMIT 20', [me]),
  ]);
  const postRows = await Promise.all(posts.map(async p => {
    const pos = await postPosition(ctx, p);
    return `<tr><td><b>${esc(p.title)}</b><small>${esc(p.id)} · ${esc(TYPES[p.type].short)} · ${esc(categoryLabel(p.category))}</small></td>
      <td>${statusPill(p.status)}${pos ? `<small>Queue position ${pos}</small>` : ''}${p.status === 'rejected' && p.reject_reason ? `<small class="mk-reason">Reason: ${esc(p.reject_reason)}</small>` : ''}</td>
      <td><small>Sent ${esc(stamp(p.created_at))}</small></td>
      <td>${p.status === 'approved' ? `<a href="${BASE}/p/${p.id}">View</a> ` : ''}${['approved', 'queued', 'reviewing'].includes(p.status) ? `<details class="mk-report"><summary class="mk-btn is-quiet">Take down</summary><form method="post" action="${BASE}/mine/${p.id}/remove">${csrfField(session)}<p>This removes the listing from the website and Discord. You can post it again later.</p><button class="mk-btn is-danger">Take it down</button></form></details>` : ''}</td></tr>`;
  }));
  const appRows = await Promise.all(apps.map(async a => {
    const pos = await appPosition(ctx, a);
    return `<tr><td><b>${esc(skillLabel(a.skill, a.tier))}</b><small>${esc(a.id)}</small></td>
      <td>${statusPill(a.status)}${pos ? `<small>Queue position ${pos}</small>` : ''}${a.status === 'rejected' && a.reject_reason ? `<small class="mk-reason">Reason: ${esc(a.reject_reason)}</small>` : ''}${a.status === 'approved' && a.role_state !== 'granted' ? '<small>Approved. Your Discord role is being assigned.</small>' : ''}</td>
      <td><small>Sent ${esc(stamp(a.created_at))}</small></td></tr>`;
  }));
  const table = (heads, rows) => `<div class="mk-scroll" tabindex="0"><table><thead><tr>${heads.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const unread = notices.filter(n => !n.read_at).length;
  const body = `<header class="mk-hero"><h1>My listings</h1><p>Your submissions, where they are in the queue and what staff decided.</p></header>
    <section><h2>Listings</h2>${posts.length ? table(['Listing', 'Status', 'Sent', ''], postRows) : empty('No listings yet', 'Listings you post show up here.', `<p><a class="mk-btn" href="${BASE}/new">Post a listing</a></p>`)}</section>
    <section><h2>Skill applications</h2>${apps.length ? table(['Skill', 'Status', 'Sent'], appRows) : empty('No applications', 'Apply for a skill role to show verified skills on For Hire listings.', `<p><a class="mk-btn is-quiet" href="${BASE}/skill">Apply for a skill role</a></p>`)}</section>
    <section><h2>Notifications${unread ? ` <span class="mk-pill is-blue">${unread} new</span>` : ''}</h2>
      ${notices.length ? `<ul class="mk-notices">${notices.map(n => `<li${n.read_at ? '' : ' class="is-new"'}><b>${esc(n.title)}</b><p>${esc(n.body)}</p><small>${esc(stamp(n.created_at))}${n.link ? ` · <a href="${esc(n.link)}">Open</a>` : ''}</small></li>`).join('')}</ul>
      ${unread ? `<form method="post" action="${BASE}/mine/read">${csrfField(session)}<button class="mk-btn is-quiet">Mark all as read</button></form>` : ''}` : '<p class="mk-fine">Nothing yet.</p>'}</section>`;
  return show(ctx, request, session, 'My listings', body);
}

async function takeDown(ctx, request, session, id) {
  const form = await post(ctx, request, session);
  if (form instanceof Response) return form;
  const p = ID.test(id) && await ctx.db.one('SELECT id, user_discord_id FROM marketplace_posts WHERE id=?', [id]);
  if (!p || p.user_discord_id !== session.discord_id) return web.notFound(ctx);
  try {
    const { discord } = await removePost(ctx, id, { id: session.discord_id, name: session.username }, 'Removed by the person who posted it', { byOwner: true });
    return go(`${BASE}/mine`, discord ? 'Your listing was taken down.' : 'Your listing was taken down from the website. Staff will tidy up the Discord post.');
  } catch (e) { if (e instanceof UserError) return go(`${BASE}/mine`, e.message, 'err'); throw e; }
}

async function markRead(ctx, request, session) {
  const form = await post(ctx, request, session);
  if (form instanceof Response) return form;
  await ctx.db.exec('UPDATE marketplace_notifications SET read_at=? WHERE user_discord_id=? AND read_at IS NULL', [ctx.now(), session.discord_id]);
  return go(`${BASE}/mine`, null);
}

// --- Skill roles -------------------------------------------------------------------------------------------------
/** What this person may apply for right now: the next tier above what they hold, in each skill with nothing already pending. */
async function eligible(ctx, session) {
  const { member, tiers } = await heldTiers(ctx, session.discord_id);
  const live = await ctx.db.all("SELECT skill, tier, status FROM skill_applications WHERE user_discord_id=? AND status IN ('queued','reviewing','approved')", [session.discord_id]);
  const options = [];
  for (const s of SKILLS) {
    const held = tiers[s.slug] ?? 0, next = held + 1;
    if (next > 3 || live.some(a => a.skill === s.slug && (a.status !== 'approved' || Number(a.tier) >= next))) continue;
    options.push({ skill: s.slug, tier: next, held, mode: held ? 'Upgrading' : 'Applying', label: `${held ? 'Upgrade to' : 'Apply for'} ${skillLabel(s.slug, next)}` });
  }
  return { member, tiers, options, live };
}

const aiRadios = () => Object.entries(AI_USAGE).map(([k, label]) => `<label class="mk-choice"><input type="radio" name="ai" value="${k}" required><span>${esc(label)}</span></label>`).join('');

async function skillPage(ctx, request, session, path) {
  const tierGrid = `<table class="mk-tiers"><thead><tr><th scope="col">Skill</th>${TIERS.map(t => `<th scope="col">${t}</th>`).join('')}</tr></thead><tbody>${SKILLS.map(s => `<tr><th scope="row">${esc(s.label)}</th>${TIERS.map((_, i) => `<td>${esc(skillLabel(s.slug, i + 1))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const intro = `<header class="mk-hero">${mascot('fire')}<h1>Skill roles</h1><p>A skill role tells people you’ve shown real work in a field. It appears on your For Hire listings. Staff grant them after reviewing your examples.</p></header>
    <section class="mk-info"><h2>How it works</h2>
      <ol class="mk-steps"><li>Apply for the next tier in a skill. You start at ${TIERS[0]}, then ${TIERS[1]}, then ${TIERS[2]}. Tiers can’t be skipped.</li>
      <li>Send ${LIMITS.examples[0]} to ${LIMITS.examples[1]} examples of your own work, say whether you used generative AI, and prove the work is yours.</li>
      <li>Staff review it. If approved, the DevLounge bot gives you the Discord role and sends you a message.</li></ol>
      <p>Your examples and proof of ownership are only seen by reviewing staff. Once the decision is recorded in the staff log, the uploaded files are deleted.</p></section>
    <section><h2>Roles</h2><div class="mk-scroll" tabindex="0">${tierGrid}</div></section>`;
  if (!session) return show(ctx, request, null, 'Skill roles', `${intro}<p><a class="mk-btn" href="/signup?return=${encodeURIComponent(path)}">Sign in with Discord to apply</a></p>`);
  const { member, tiers, options, live } = await eligible(ctx, session);
  const mine = Object.entries(tiers).map(([s, t]) => pill(skillLabel(s, t), 'blue')).join(' ');
  let formHtml;
  if (!member) formHtml = empty('Join the server first', 'Skill roles are Discord roles, so you need to be in the DevLounge server to apply.');
  else if (!options.length) formHtml = empty('Nothing to apply for right now', live.some(a => a.status !== 'approved') ? 'You have an application waiting for review. You can apply for the next tier once it’s decided.' : 'You hold the top tier in every skill, or your approved roles are still being assigned.');
  else formHtml = `<form class="mk-form" method="post" action="${BASE}/skill" enctype="multipart/form-data">${csrfField(session)}
      <label>Applying for<select name="target" required>${options.map(o => `<option value="${o.skill}:${o.tier}">${esc(o.mode)}: ${esc(skillLabel(o.skill, o.tier))}</option>`).join('')}</select><small>You can only apply for the next tier. “Upgrading” means you already hold the tier below.</small></label>
      <label>Your experience<textarea name="experience" required rows="5" minlength="${LIMITS.experience[0]}" maxlength="${LIMITS.experience[1]}"></textarea><small>What you’ve built, for how long, and in which tools.</small></label>
      <fieldset><legend>Work examples</legend>
        <p class="mk-fine">Send ${LIMITS.examples[0]} to ${LIMITS.examples[1]} examples in total, counting images, links and videos together.</p>
        <label>Images<input type="file" name="example_images" accept="image/png,image/jpeg,image/webp,image/gif" multiple></label>
        <label>Links<textarea name="example_links" rows="3" placeholder="https://"></textarea><small>One per line. Must start with https://</small></label>
        <label>Videos<textarea name="example_videos" rows="2" placeholder="https://www.youtube.com/watch?v="></textarea><small>YouTube links only, one per line. Other video sites and uploads aren’t accepted.</small></label>
      </fieldset>
      <fieldset><legend>Did you use generative AI to make this work?</legend>${aiRadios()}</fieldset>
      <fieldset><legend>Proof of ownership</legend>
        <p class="mk-fine">Show the work is yours: screenshots of the project files or place with your account visible, commit history, a Creator Hub page. Only reviewing staff can see this.</p>
        <label>Images<input type="file" name="proof_images" accept="image/png,image/jpeg,image/webp,image/gif" multiple></label>
        <label>Links<textarea name="proof_links" rows="2" placeholder="https://"></textarea></label>
      </fieldset>
      <button class="mk-btn" type="submit">Submit application</button></form>`;
  return show(ctx, request, session, 'Skill roles', `${intro}<section><h2>Apply</h2>${mine ? `<p>Your roles: ${mine}</p>` : ''}${formHtml}</section>`);
}

async function submitSkill(ctx, request, session) {
  const form = await post(ctx, request, session);
  if (form instanceof Response) return form;
  const fail = (message, status = 400) => go(`${BASE}/skill`, message, 'err');
  try {
    const [skill, tierRaw] = String(form.get('target') ?? '').split(':'), tier = Number(tierRaw);
    if (!CATEGORY[skill] || ![1, 2, 3].includes(tier)) throw new UserError('Choose what you’re applying for.');
    // Eligibility is decided here, from live Discord roles and our own records, never from the form.
    const { member, options } = await eligible(ctx, session);
    if (!member) throw new UserError('Join the DevLounge server before applying.');
    const ok = options.find(o => o.skill === skill && o.tier === tier);
    if (!ok) throw new UserError('You can’t apply for that right now. You may already hold it, have it waiting for review, or need the tier below first.');
    const experience = text(form, 'experience', 'Your experience', LIMITS.experience), ai = oneOf(form, 'ai', AI_USAGE, 'answer about generative AI');
    const exLinks = links(form, 'example_links', LIMITS.examples[1]), exVideos = links(form, 'example_videos', LIMITS.examples[1], { youtubeOnly: true });
    const budget = 12 * 1048576;
    const exPics = await images(form, 'example_images', LIMITS.examples[1], budget);
    const proofPics = await images(form, 'proof_images', LIMITS.proof, budget);
    if (exPics.reduce((n, i) => n + i.bytes.length, 0) + proofPics.reduce((n, i) => n + i.bytes.length, 0) > budget) throw new UserError('Images can add up to 12 MB in total.');
    const proofLinks = links(form, 'proof_links', LIMITS.proof);
    const count = exPics.length + exLinks.length + exVideos.length;
    if (count < LIMITS.examples[0]) throw new UserError(`Add at least ${LIMITS.examples[0]} work examples. You added ${count}.`);
    if (count > LIMITS.examples[1]) throw new UserError(`Add at most ${LIMITS.examples[1]} work examples. You added ${count}.`);
    if (exLinks.some(isYoutube)) throw new UserError('Put YouTube links in the Videos box.');
    if (!proofPics.length && !proofLinks.length) throw new UserError('Add proof that the work is yours: an image or a link.');
    const id = newId('SK'), now = ctx.now(), who = { id: session.discord_id, name: session.username };
    try {
      await ctx.db.batch([
        ['INSERT INTO skill_applications (id, user_discord_id, user_username, skill, tier, experience, ai_usage, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [id, session.discord_id, session.username, skill, tier, experience, ai, 'queued', now, now]],
        ...mediaStmts('skill_application_examples', 'application_id', id, [...exLinks, ...exVideos], exPics, now, Object.fromEntries(exVideos.map(v => [v, 'youtube']))),
        ...mediaStmts('skill_application_evidence', 'application_id', id, proofLinks, proofPics, now),
        audit(id, 'user', who, 'application.submitted', { skill, tier }, now),
      ]);
    } catch (e) {
      if (/UNIQUE/i.test(e?.message ?? '')) throw new UserError('You already have this application waiting for review or approved.');
      throw e;
    }
    const row = await ctx.db.one('SELECT * FROM skill_applications WHERE id=?', [id]);
    const position = await appPosition(ctx, row);
    await ctx.db.batch([userNotice(session.discord_id, id, 'skill.received', 'Skill application received', `Your application for ${skillLabel(skill, tier)} is in the queue at position ${position}. ID: ${id}.`, '/marketplace/mine', 'received', now)]);
    await notifyStaff(ctx, id, 'skill.new', 'New skill application', `${id}: ${skillLabel(skill, tier)}`, `/market/skills/${id}`, 'new');
    await deliverDms(ctx, id).catch(() => {});
    return go(`${BASE}/mine`, `Application ${id} submitted. You’re number ${position} in the skill queue.`);
  } catch (e) { if (e instanceof UserError) return fail(e.message); throw e; }
}

// --- Entry -------------------------------------------------------------------------------------------------------
export async function handleMarketplace(ctx, request, url, path) {
  const get = request.method === 'GET' || request.method === 'HEAD';
  const session = await currentSession(ctx, request);
  let m;
  if (get) {
    if (path === BASE) return browse(ctx, request, url, session);
    if ((m = path.match(/^\/marketplace\/p\/([A-Z0-9-]+)$/))) return listing(ctx, request, session, m[1]);
    if ((m = path.match(/^\/marketplace\/media\/([a-f0-9]{32})$/))) return media(ctx, session, m[1]);
    if (path === `${BASE}/new`) return chooser(ctx, request, session);
    if ((m = path.match(/^\/marketplace\/new\/(lfd|fh)$/))) return postFormPage(ctx, request, session, m[1].toUpperCase(), path);
    if (path === `${BASE}/mine`) return mine(ctx, request, session, path);
    const listed = async (res, about) => (session ? res : web.forSearch(ctx, await res, path, about)); // the signed-out version is the one search engines see
    if (path === `${BASE}/rules`) return listed(show(ctx, request, session, 'Market Rules', `<header class="mk-hero"><h1>Market Rules</h1></header><article class="mk-rules">${rulesHtml}</article>`), 'The rules for hiring and getting hired on the DevLounge Marketplace: what you can post, what isn’t allowed, and how to stay safe.');
    if (path === `${BASE}/skill`) return listed(skillPage(ctx, request, session, path), 'How Roblox developers earn Starter, Evolving and Master skill roles on DevLounge: send in your work, and staff review it.');
    return web.notFound(ctx);
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if ((m = path.match(/^\/marketplace\/new\/(lfd|fh)$/))) return submitListing(ctx, request, session, m[1].toUpperCase());
  if ((m = path.match(/^\/marketplace\/p\/([A-Z0-9-]+)\/report$/))) return report(ctx, request, session, m[1]);
  if ((m = path.match(/^\/marketplace\/mine\/([A-Z0-9-]+)\/remove$/))) return takeDown(ctx, request, session, m[1]);
  if (path === `${BASE}/mine/read`) return markRead(ctx, request, session);
  if (path === `${BASE}/skill`) return submitSkill(ctx, request, session);
  return new Response('Not found', { status: 404, headers: web.SECURITY_HEADERS });
}
