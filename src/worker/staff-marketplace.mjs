/**
 * Marketplace Staff: the LFD and FH queues, skill applications, review history and reports.
 *
 * Every page and action asks marketAccess() first, from roles read live from Discord for this request. Who approved a listing is
 * stored here for staff and is never put on the public site or in the Discord post. Evidence files are private to this host.
 */
import { esc, stamp } from './web.mjs';
import { UserError } from './util.mjs';
import { view, done, missing, forbidden, PAGE_HEADERS } from './staff-kit.mjs';
import { empty, pill, when, day, csrfField, confirm } from './staff-ui.mjs';
import { change, guard } from './appeals-data.mjs';
import {
  TYPES, METHODS, PAY_TYPES, AI_USAGE, STATUS_LABEL, LIMITS, ID, categoryLabel, skillLabel, money, marketAccess,
  audit, userNotice, deliverDms, publishPost, removePost, grantRole, logAndPurge, postPosition, appPosition, listingUrl,
} from './marketplace-data.mjs';

const PER_PAGE = 20;
const TONE = { queued: 'warn', reviewing: 'blue', approved: 'ok', rejected: 'bad', removed: '' };
const statusPill = s => pill(STATUS_LABEL[s] ?? s, TONE[s]);
const who = p => ({ id: p.id, name: p.name });
const access = c => marketAccess(c.p, c.ctx.market);
/** Coarse gate for the router. The real, configurable checks run in each handler. */
const member = p => (p.ranks.MARKETPLACE_STAFF ?? 0) > 0 || marketAccess(p, { permissions: {} }).top;
const reason = (form, label = 'A reason') => {
  const v = String(form.get('reason') ?? '').replace(/\r\n?/g, '\n').trim();
  if (v.length < LIMITS.reason[0]) throw new UserError(`${label} is required (at least ${LIMITS.reason[0]} characters).`);
  if (v.length > LIMITS.reason[1]) throw new UserError(`${label} must be ${LIMITS.reason[1]} characters or fewer.`);
  return v;
};
const pageOf = c => Math.min(1000, Math.max(1, parseInt(c.url.searchParams.get('page'), 10) || 1));
const pager = (c, page, total) => {
  const last = Math.max(1, Math.ceil(total / PER_PAGE));
  if (last < 2) return '';
  const at = n => { const u = new URL(c.url); u.searchParams.set('page', n); return `${u.pathname}${u.search}`; };
  return `<p class="hint">${page > 1 ? `<a href="${esc(at(page - 1))}">Previous</a> · ` : ''}Page ${page} of ${last}${page < last ? ` · <a href="${esc(at(page + 1))}">Next</a>` : ''}</p>`;
};
const FILTERS = { open: ["status IN ('queued','reviewing')", 'In queue'], approved: ["status='approved'", 'Approved'], rejected: ["status='rejected'", 'Rejected'], removed: ["status='removed'", 'Removed'], all: ['1=1', 'All'] };
const tabs = (c, base, current, counts) => `<nav class="tabs" aria-label="Status">${Object.entries(FILTERS).map(([k, [, label]]) => `<a href="${base}?filter=${k}"${k === current ? ' aria-current="page"' : ''}>${esc(label)} <span class="hint">${counts[k] ?? 0}</span></a>`).join('')}</nav>`;

// --- Listings ----------------------------------------------------------------------------------------------------

/** The review feed: the queue as one scrolling page. Only the oldest listing can be decided; the rest unlock one at a time. */
const FEED_SIZE = 15;
async function feedPosts(c, type, counts) {
  const { ctx, p } = c, a = access(c), base = `/market/${type.toLowerCase()}`, ret = `${base}?filter=open`;
  const rows = await ctx.db.all(`SELECT * FROM marketplace_posts WHERE type=? AND status IN ('queued','reviewing') ORDER BY created_at ASC, id LIMIT ?`, [type, FEED_SIZE]);
  const media = rows.length ? await ctx.db.all(`SELECT post_id, id, kind, url FROM marketplace_post_media WHERE post_id IN (${rows.map(() => '?').join(',')}) ORDER BY created_at, id`, rows.map(r => r.id)) : [];
  const card = (post, i) => {
    const n = i + 1;
    if (i > 0) return `<article class="feed-card locked" aria-label="Locked listing ${n}"><header><b>#${n}</b> <span class="hint">Opens after you decide on #${n - 1}</span></header></article>`;
    const mine = post.reviewer_id === p.id, blocked = post.status === 'reviewing' && !mine && !a.all;
    const m = media.filter(x => x.post_id === post.id), pics = m.filter(x => x.kind === 'image'), refs = m.filter(x => x.kind === 'link');
    const skills = JSON.parse(post.skills_json || '[]'), badges = JSON.parse(post.badges_json || '[]');
    return `<article class="feed-card" id="p-${esc(post.id)}"><header><b>#${n}</b> ${pill(TYPES[type].name)} ${pill(categoryLabel(post.category))} <span class="hint">${esc(post.user_username)} · ${when(post.created_at)}</span></header>
      <h3><a href="${base}/${esc(post.id)}">${esc(post.title)}</a></h3>
      <p class="pre">${esc(post.description)}</p>
      <p class="hint">${esc(money(post.amount_hundredths, post.payment_method))} via ${esc(METHODS[post.payment_method])}, ${esc(PAY_TYPES[post.payment_type][0])}${badges.length ? ` · ${esc(badges.join(', '))}` : ''}${skills.length ? ` · ${esc(skills.join(', '))}` : ''}</p>
      ${pics.length ? `<div class="thumbs">${pics.map(x => `<a href="/market/file/post/${x.id}"><img src="/market/file/post/${x.id}" alt="" width="180" height="110" loading="lazy"></a>`).join('')}</div>` : ''}
      ${refs.length ? `<ul>${refs.map(x => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(x.url)}</a></li>`).join('')}</ul>` : ''}
      ${blocked ? `<p class="notice-bar">${esc(post.reviewer_name)} is reviewing this. Senior staff can take it over from its page.</p>` : `<div class="feed-actions">
        <form method="post" action="${base}/${esc(post.id)}/approve" class="inline">${csrfField(c)}<input type="hidden" name="return" value="${ret}"><button class="btn" type="submit">Approve</button></form>
        <details class="feed-reject"><summary class="btn danger">Reject</summary>
          <form method="post" action="${base}/${esc(post.id)}/reject" class="stack">${csrfField(c)}<input type="hidden" name="return" value="${ret}">
            <label>Reason, sent to the person<textarea name="reason" required minlength="5" maxlength="1000" rows="3"></textarea></label><button class="btn danger" type="submit">Reject listing</button></form></details></div>`}
    </article>`;
  };
  const body = `<h2>${esc(TYPES[type].name)} posts</h2><p class="sub">Oldest first. Decide on one to open the next.</p>${tabs(c, base, 'open', counts)}
    ${rows.length ? `<div class="feed">${rows.map(card).join('')}${counts.open > rows.length ? `<p class="hint">${counts.open - rows.length} more after these.</p>` : ''}</div>` : empty('inbox', 'You’re all caught up', 'No listings are waiting for review.')}`;
  return view(`${TYPES[type].short} Posts`, `m-${type.toLowerCase()}`, body);
}

async function listPosts(c) {
  const type = c.params.type.toUpperCase();
  if (!TYPES[type]) return missing();
  if (!access(c).listings) return forbidden();
  const { ctx } = c, filter = Object.hasOwn(FILTERS, c.url.searchParams.get('filter')) ? c.url.searchParams.get('filter') : 'open', page = pageOf(c);
  const [rows, total, groups] = await Promise.all([
    ctx.db.all(`SELECT id, title, user_username, category, status, reviewer_name, created_at FROM marketplace_posts WHERE type=? AND ${FILTERS[filter][0]} ORDER BY created_at ${filter === 'open' ? 'ASC' : 'DESC'}, id LIMIT ? OFFSET ?`, [type, PER_PAGE, (page - 1) * PER_PAGE]),
    ctx.db.one(`SELECT COUNT(*) n FROM marketplace_posts WHERE type=? AND ${FILTERS[filter][0]}`, [type]),
    ctx.db.all('SELECT status, COUNT(*) n FROM marketplace_posts WHERE type=? GROUP BY status', [type]),
  ]);
  const n = Object.fromEntries(groups.map(g => [g.status, Number(g.n)]));
  const counts = { open: (n.queued ?? 0) + (n.reviewing ?? 0), approved: n.approved ?? 0, rejected: n.rejected ?? 0, removed: n.removed ?? 0, all: Object.values(n).reduce((a, b) => a + b, 0) };
  if (filter === 'open' && page === 1) return feedPosts(c, type, counts);
  const base = `/market/${type.toLowerCase()}`;
  const body = `<h2>${esc(TYPES[type].name)} posts</h2><p class="sub">Oldest first. Nothing here is public until it’s approved.</p>${tabs(c, base, filter, counts)}
    ${rows.length ? `<div class="panel flush"><table class="tbl"><thead><tr><th>${filter === 'open' ? 'Queue' : 'ID'}</th><th>Listing</th><th>Posted by</th><th>Category</th><th>Status</th><th>Sent</th></tr></thead><tbody>${rows.map((r, i) => `<tr>
      <td>${filter === 'open' ? `<b>#${(page - 1) * PER_PAGE + i + 1}</b><br><span class="hint">${esc(r.id)}</span>` : `<b>${esc(r.id)}</b>`}</td>
      <td><a href="${base}/${esc(r.id)}">${esc(r.title)}</a></td><td>${esc(r.user_username)}</td><td>${esc(categoryLabel(r.category))}</td>
      <td>${statusPill(r.status)}${r.status === 'reviewing' ? `<br><span class="hint">${esc(r.reviewer_name)}</span>` : ''}</td><td>${when(r.created_at)}</td></tr>`).join('')}</tbody></table></div>${pager(c, page, Number(total.n))}`
      : empty('inbox', 'Nothing here', filter === 'open' ? 'No listings are waiting for review.' : 'No listings match this filter.')}`;
  return view(`${TYPES[type].short} Posts`, `m-${type.toLowerCase()}`, body);
}

const trail = async (ctx, ref) => (await ctx.db.all('SELECT * FROM marketplace_audit_logs WHERE ref=? ORDER BY id', [ref])).map(r => `<li><b>${esc(r.action)}</b> · ${esc(r.actor_name)} <span class="hint">${esc(stamp(r.at))}</span></li>`).join('');

async function showPost(c) {
  const { ctx, p } = c, a = access(c), type = c.params.type.toUpperCase();
  if (!TYPES[type] || !ID.test(c.params.id)) return missing();
  if (!a.listings) return forbidden();
  const post = await ctx.db.one('SELECT * FROM marketplace_posts WHERE id=? AND type=?', [c.params.id, type]);
  if (!post) return missing();
  const [media, pub, reports] = await Promise.all([
    ctx.db.all('SELECT id, kind, url FROM marketplace_post_media WHERE post_id=? ORDER BY created_at, id', [post.id]),
    ctx.db.one('SELECT * FROM marketplace_post_publications WHERE post_id=?', [post.id]),
    a.history ? ctx.db.all('SELECT * FROM marketplace_reports WHERE post_id=? ORDER BY created_at', [post.id]) : [],
  ]);
  const pos = await postPosition(ctx, post), mine = post.reviewer_id === p.id, open = ['queued', 'reviewing'].includes(post.status);
  const blocked = post.status === 'reviewing' && !mine && !a.all;
  const base = `/market/${type.toLowerCase()}/${post.id}`;
  const skills = JSON.parse(post.skills_json || '[]'), badges = JSON.parse(post.badges_json || '[]');
  const actions = [];
  if (open && !blocked) {
    if (post.status === 'queued') actions.push(`<form method="post" action="${base}/review" class="inline">${csrfField(c)}<button class="btn sm ghost">Start review</button></form>`);
    actions.push(confirm(c, { id: 'approve', open: 'Approve', title: 'Approve this listing?', text: 'It goes live on the website and is posted in its Discord channel. The person is told. Your name stays internal.', action: `${base}/approve`, confirmLabel: 'Approve and publish' }));
    actions.push(confirm(c, { id: 'reject', open: 'Reject', title: 'Reject this listing?', text: 'The person is told why. Be specific, so they can fix it.', action: `${base}/reject`, confirmLabel: 'Reject listing', danger: true, button: 'btn sm danger', fields: '<label>Reason<textarea name="reason" required minlength="5" maxlength="1000" rows="4"></textarea></label>' }));
  }
  if (post.status === 'reviewing' && !mine && a.all) actions.push(`<form method="post" action="${base}/review" class="inline">${csrfField(c)}<button class="btn sm ghost">Take over review</button></form>`);
  if (post.status === 'approved' && a.all && (!pub || pub.state === 'failed' || pub.state === 'pending')) actions.push(`<form method="post" action="${base}/publish" class="inline">${csrfField(c)}<button class="btn sm">Retry Discord post</button></form>`);
  if (post.status === 'approved' && a.remove) actions.push(confirm(c, { id: 'remove', open: 'Remove listing', title: 'Remove this listing?', text: 'It disappears from the website and its Discord post is replaced with a removed notice.', action: `${base}/remove`, confirmLabel: 'Remove listing', danger: true, button: 'btn sm danger', fields: '<label>Reason<textarea name="reason" required minlength="5" maxlength="1000" rows="3"></textarea></label>' }));
  const pics = media.filter(m => m.kind === 'image'), refs = media.filter(m => m.kind === 'link');
  const body = `<p class="hint"><a href="/market/${type.toLowerCase()}">← ${esc(TYPES[type].short)} posts</a></p>
    <div class="panel"><h2>${esc(post.title)}</h2><p>${statusPill(post.status)} ${pill(TYPES[type].name)} ${pill(categoryLabel(post.category))}${pos ? ` ${pill(`Queue position ${pos}`)}` : ''}</p>
      ${blocked ? `<p class="notice-bar">${esc(post.reviewer_name)} is reviewing this. Senior staff can take it over.</p>` : ''}
      <dl class="facts"><div><dt>Posted by</dt><dd>${esc(post.user_username)} <span class="hint">${esc(post.user_discord_id)}</span></dd></div><div><dt>ID</dt><dd>${esc(post.id)}</dd></div>
      <div><dt>Payment</dt><dd>${esc(money(post.amount_hundredths, post.payment_method))} via ${esc(METHODS[post.payment_method])}, ${esc(PAY_TYPES[post.payment_type][0])}</dd></div>
      ${badges.length ? `<div><dt>Badges (from Discord)</dt><dd>${esc(badges.join(', '))}</dd></div>` : ''}
      ${skills.length ? `<div><dt>Verified skills (from Discord)</dt><dd>${esc(skills.join(', '))}</dd></div>` : ''}
      <div><dt>Sent</dt><dd>${when(post.created_at)}</dd></div>
      ${post.reviewer_name ? `<div><dt>${post.status === 'reviewing' ? 'Reviewing' : 'Reviewed by'}</dt><dd>${esc(post.reviewer_name)} ${post.reviewed_at ? `<span class="hint">${when(post.reviewed_at)}</span>` : ''}</dd></div>` : ''}
      ${post.reject_reason ? `<div><dt>Rejection reason</dt><dd>${esc(post.reject_reason)}</dd></div>` : ''}${post.removed_at ? `<div><dt>Removed</dt><dd>${esc(post.removed_by_name)}: ${esc(post.removed_reason ?? '')} <span class="hint">${when(post.removed_at)}</span></dd></div>` : ''}</dl>
      <p class="pre">${esc(post.description)}</p>
      ${pics.length ? `<div class="thumbs">${pics.map(m => `<a href="/market/file/post/${m.id}"><img src="/market/file/post/${m.id}" alt="" width="180" height="110" loading="lazy"></a>`).join('')}</div>` : ''}
      ${refs.length ? `<h3>${post.type === 'FH' ? 'Past work' : 'References'}</h3><ul>${refs.map(m => `<li><a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(m.url)}</a></li>`).join('')}</ul>` : ''}
      ${pub ? `<p>Discord: ${pill(pub.state, pub.state === 'published' ? 'ok' : pub.state === 'failed' ? 'bad' : 'warn')} ${pub.error ? `<span class="hint">${esc(pub.error)}</span>` : ''}${post.status === 'approved' ? ` <a href="${esc(new URL(listingUrl(ctx, post.id)).pathname)}">Public page</a>` : ''}</p>` : ''}
      <div class="actions">${actions.join('')}</div></div>
    ${reports.length ? `<div class="panel"><h3>Reports</h3><ul>${reports.map(r => `<li>${pill(r.status, r.status === 'open' ? 'warn' : '')} ${esc(r.reason)} <span class="hint">${when(r.created_at)}</span></li>`).join('')}</ul></div>` : ''}
    ${a.history ? `<div class="panel"><h3>History</h3><ul>${await trail(ctx, post.id)}</ul></div>` : ''}`;
  return view(post.title, `m-${type.toLowerCase()}`, body);
}

async function postAction(c, fn) {
  const { ctx } = c, a = access(c), type = c.params.type.toUpperCase();
  if (!TYPES[type] || !ID.test(c.params.id)) return missing();
  if (!a.listings) return forbidden();
  const post = await ctx.db.one('SELECT * FROM marketplace_posts WHERE id=? AND type=?', [c.params.id, type]);
  if (!post) return missing();
  return fn(post, a, `/market/${type.toLowerCase()}/${post.id}`);
}
const lockBy = (a, p) => (a.all ? ['', []] : [' AND (reviewer_id IS NULL OR reviewer_id=? OR status=\'queued\')', [p.id]]);

/** The feed sends people back to the feed, so the next listing opens. Only paths inside /market are accepted. */
const backTo = (c, back) => { const r = String(c.form?.get('return') ?? ''); return /^\/market\/(lfd|fh)(\?filter=open)?$/.test(r) ? r : back; };

const startReview = c => postAction(c, async (post, a, back) => {
  const now = c.ctx.now(), [extra, args] = lockBy(a, c.p);
  const ok = await change(c.ctx, [`UPDATE marketplace_posts SET status='reviewing', reviewer_id=?, reviewer_name=?, updated_at=? WHERE id=? AND status IN ('queued','reviewing')${extra}`, [c.p.id, c.p.name, now, post.id, ...args]], [audit(post.id, 'staff', who(c.p), 'post.review_started', null, now)]);
  return done(back, ok ? 'You’re reviewing this listing.' : 'Someone else is already reviewing it.', ok ? 'ok' : 'err');
});

const approvePost = c => postAction(c, async (post, a, back) => {
  const { ctx } = c, now = ctx.now(), [extra, args] = lockBy(a, c.p);
  const ok = await change(ctx, [`UPDATE marketplace_posts SET status='approved', reviewer_id=?, reviewer_name=?, reviewed_at=?, updated_at=? WHERE id=? AND status IN ('queued','reviewing')${extra}`, [c.p.id, c.p.name, now, now, post.id, ...args]],
    [audit(post.id, 'staff', who(c.p), 'post.approved', null, now), userNotice(post.user_discord_id, post.id, 'post.approved', 'Your listing was approved', `“${post.title}” is live on the Marketplace and posted in Discord.`, `/marketplace/p/${post.id}`, 'decision', now)]);
  if (!ok) return done(backTo(c, back), 'This listing was already decided, or someone else is reviewing it.', 'err');
  // The listing is live on the website now. The Discord post and the DM happen in the background, and the hourly run retries a failure.
  ctx.defer(async () => { await publishPost(ctx, post.id); await deliverDms(ctx, post.id).catch(() => {}); });
  return done(backTo(c, back), 'Approved. It’s live on the website and is being posted to Discord.');
});

const rejectPost = c => postAction(c, async (post, a, back) => {
  const { ctx } = c, now = ctx.now(), why = reason(c.form), [extra, args] = lockBy(a, c.p);
  const ok = await change(ctx, [`UPDATE marketplace_posts SET status='rejected', reviewer_id=?, reviewer_name=?, reviewed_at=?, reject_reason=?, updated_at=? WHERE id=? AND status IN ('queued','reviewing')${extra}`, [c.p.id, c.p.name, now, why, now, post.id, ...args]],
    [audit(post.id, 'staff', who(c.p), 'post.rejected', { reason: why }, now), userNotice(post.user_discord_id, post.id, 'post.rejected', 'Your listing wasn’t approved', `“${post.title}” was rejected. Reason: ${why}`, '/marketplace/mine', 'decision', now)]);
  if (ok) ctx.defer(() => deliverDms(ctx, post.id));
  return done(backTo(c, back), ok ? 'Rejected. The person is being told why.' : 'This listing was already decided, or someone else is reviewing it.', ok ? 'ok' : 'err');
});

const retryPublish = c => postAction(c, async (post, a, back) => {
  if (!a.all) return forbidden();
  const res = await publishPost(c.ctx, post.id);
  return done(back, res.ok ? (res.already ? 'It’s already posted in Discord.' : 'Posted in Discord.') : res.error, res.ok ? 'ok' : 'err');
});

const removeListing = c => postAction(c, async (post, a, back) => {
  if (!a.remove) return forbidden();
  const why = reason(c.form);
  const { discord } = await removePost(c.ctx, post.id, who(c.p), why);
  await c.ctx.db.batch([userNotice(post.user_discord_id, post.id, 'post.removed', 'Your listing was removed', `“${post.title}” was removed by staff. Reason: ${why}`, '/marketplace/mine', 'removed', c.ctx.now())]);
  await deliverDms(c.ctx, post.id).catch(() => {});
  return done(back, discord ? 'Removed from the website and Discord.' : 'Removed from the website. Discord couldn’t be updated; edit that message by hand.', discord ? 'ok' : 'err');
});

// --- Skill applications ------------------------------------------------------------------------------------------
const tierList = a => (a.all ? [1, 2, 3] : a.skillTiers);
async function listSkills(c) {
  const { ctx } = c, a = access(c), tiers = tierList(a);
  if (!tiers.length) return forbidden();
  const filter = Object.hasOwn(FILTERS, c.url.searchParams.get('filter')) ? c.url.searchParams.get('filter') : 'open', page = pageOf(c);
  const inTiers = `tier IN (${tiers.map(() => '?').join(',')})`, f = FILTERS[filter][0].replace("status='removed'", '0');
  const [rows, total, groups] = await Promise.all([
    ctx.db.all(`SELECT id, user_username, skill, tier, status, reviewer_name, role_state, log_state, created_at FROM skill_applications WHERE ${inTiers} AND ${f} ORDER BY created_at ${filter === 'open' ? 'ASC' : 'DESC'}, id LIMIT ? OFFSET ?`, [...tiers, PER_PAGE, (page - 1) * PER_PAGE]),
    ctx.db.one(`SELECT COUNT(*) n FROM skill_applications WHERE ${inTiers} AND ${f}`, tiers),
    ctx.db.all(`SELECT status, COUNT(*) n FROM skill_applications WHERE ${inTiers} GROUP BY status`, tiers),
  ]);
  const n = Object.fromEntries(groups.map(g => [g.status, Number(g.n)]));
  const counts = { open: (n.queued ?? 0) + (n.reviewing ?? 0), approved: n.approved ?? 0, rejected: n.rejected ?? 0, all: Object.values(n).reduce((x, y) => x + y, 0) };
  const body = `<h2>Skill applications</h2><p class="sub">${a.all ? 'Every tier.' : `You can review ${tiers.map(t => ['Starter', 'Evolving', 'Master'][t - 1]).join(', ')} applications.`} Oldest first. Examples and proof are private to staff.</p>${tabs(c, '/market/skills', filter, counts).replace(/<a href="[^"]*filter=removed"[^>]*>.*?<\/a>/, '')}
    ${rows.length ? `<div class="panel flush"><table class="tbl"><thead><tr><th>${filter === 'open' ? 'Queue' : 'ID'}</th><th>Applicant</th><th>Applying for</th><th>Status</th><th>Sent</th></tr></thead><tbody>${rows.map((r, i) => `<tr>
      <td>${filter === 'open' ? `<b>#${(page - 1) * PER_PAGE + i + 1}</b><br><span class="hint">${esc(r.id)}</span>` : `<b>${esc(r.id)}</b>`}</td><td><a href="/market/skills/${esc(r.id)}">${esc(r.user_username)}</a></td><td>${esc(skillLabel(r.skill, r.tier))}</td>
      <td>${statusPill(r.status)}${r.status === 'approved' && r.role_state !== 'granted' ? '<br>' + (r.role_state === 'failed' ? pill('Role not assigned', 'bad') : pill('Assigning role', 'warn')) : ''}${['approved', 'rejected'].includes(r.status) && r.log_state !== 'posted' ? '<br>' + pill('Log pending', 'warn') : ''}</td><td>${when(r.created_at)}</td></tr>`).join('')}</tbody></table></div>${pager(c, page, Number(total.n))}`
      : empty('inbox', 'Nothing here', 'No applications match this filter.')}`;
  return view('Skill Applications', 'm-skills', body);
}

async function skillContext(c) {
  const a = access(c);
  if (!ID.test(c.params.id) || !c.params.id.startsWith('SK-')) return { res: missing() };
  const app = await c.ctx.db.one('SELECT * FROM skill_applications WHERE id=?', [c.params.id]);
  if (!app) return { res: missing() };
  if (!tierList(a).includes(Number(app.tier))) return { res: forbidden() };
  return { app, a };
}

async function showSkill(c) {
  const { res, app, a } = await skillContext(c);
  if (res) return res;
  const { ctx, p } = c;
  const [examples, proof] = await Promise.all([
    ctx.db.all('SELECT id, kind, url, data IS NOT NULL AS has_data FROM skill_application_examples WHERE application_id=? ORDER BY created_at, id', [app.id]),
    ctx.db.all('SELECT id, kind, url, data IS NOT NULL AS has_data FROM skill_application_evidence WHERE application_id=? ORDER BY created_at, id', [app.id]),
  ]);
  const pos = await appPosition(ctx, app), mine = app.reviewer_id === p.id, open = ['queued', 'reviewing'].includes(app.status);
  const blocked = app.status === 'reviewing' && !mine && !a.all, base = `/market/skills/${app.id}`;
  const list = items => items.map(m => m.kind === 'image' ? (Number(m.has_data) ? `<a href="/market/file/${items === examples ? 'example' : 'proof'}/${m.id}"><img src="/market/file/${items === examples ? 'example' : 'proof'}/${m.id}" alt="" width="180" height="110" loading="lazy"></a>` : '') : (m.url ? `<p>${m.kind === 'youtube' ? pill('YouTube') : ''} <a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(m.url)}</a></p>` : '')).join('');
  const actions = [];
  if (open && !blocked) {
    if (app.status === 'queued') actions.push(`<form method="post" action="${base}/review" class="inline">${csrfField(c)}<button class="btn sm ghost">Start review</button></form>`);
    actions.push(confirm(c, { id: 'approve', open: 'Approve', title: `Approve ${skillLabel(app.skill, app.tier)}?`, text: 'LoungeBot gives them the Discord role and sends them a message. The decision is posted to the staff log and their uploaded files are then deleted.', action: `${base}/approve`, confirmLabel: 'Approve and assign role' }));
    actions.push(confirm(c, { id: 'reject', open: 'Reject', title: 'Reject this application?', text: 'They’re told why, and can apply again.', action: `${base}/reject`, confirmLabel: 'Reject application', danger: true, button: 'btn sm danger', fields: '<label>Reason<textarea name="reason" required minlength="5" maxlength="1000" rows="4"></textarea></label>' }));
  }
  if (app.status === 'reviewing' && !mine && a.all) actions.push(`<form method="post" action="${base}/review" class="inline">${csrfField(c)}<button class="btn sm ghost">Take over review</button></form>`);
  if (app.status === 'approved' && app.role_state !== 'granted' && a.all) actions.push(`<form method="post" action="${base}/role" class="inline">${csrfField(c)}<button class="btn sm">Retry assigning role</button></form>`);
  if (['approved', 'rejected'].includes(app.status) && app.log_state !== 'posted' && a.all) actions.push(`<form method="post" action="${base}/log" class="inline">${csrfField(c)}<button class="btn sm">Retry staff log</button></form>`);
  const purged = !!app.evidence_purged_at;
  const body = `<p class="hint"><a href="/market/skills">← Skill applications</a></p>
    <div class="panel"><h2>${esc(skillLabel(app.skill, app.tier))}</h2><p>${statusPill(app.status)} ${pos ? pill(`Queue position ${pos}`) : ''}</p>
      ${blocked ? `<p class="notice-bar">${esc(app.reviewer_name)} is reviewing this. Senior staff can take it over.</p>` : ''}
      <dl class="facts"><div><dt>Applicant</dt><dd>${esc(app.user_username)} <span class="hint">${esc(app.user_discord_id)}</span></dd></div><div><dt>ID</dt><dd>${esc(app.id)}</dd></div><div><dt>Sent</dt><dd>${when(app.created_at)}</dd></div>
      <div><dt>Generative AI</dt><dd>${esc(AI_USAGE[app.ai_usage])}</dd></div>
      ${app.reviewer_name ? `<div><dt>${open ? 'Reviewing' : 'Reviewed by'}</dt><dd>${esc(app.reviewer_name)}</dd></div>` : ''}${app.reject_reason ? `<div><dt>Rejection reason</dt><dd>${esc(app.reject_reason)}</dd></div>` : ''}
      ${app.status === 'approved' ? `<div><dt>Discord role</dt><dd>${app.role_state === 'granted' ? pill('Assigned', 'ok') : app.role_state === 'failed' ? pill('Not assigned', 'bad') : pill('Assigning…', 'warn')} ${esc(app.role_error ?? '')}</dd></div>` : ''}
      ${['approved', 'rejected'].includes(app.status) ? `<div><dt>Staff log</dt><dd>${app.log_state === 'posted' ? pill('Posted', 'ok') : app.log_state === 'failed' ? pill('Not posted', 'bad') : pill('Posting…', 'warn')} ${esc(app.log_error ?? '')}</dd></div>` : ''}</dl>
      <h3>Experience</h3><p class="pre">${esc(app.experience)}</p>
      <h3>Work examples</h3>${purged ? '<p class="hint">Deleted after the decision was logged.</p>' : `<div class="thumbs">${list(examples)}</div>`}
      <h3>Proof of ownership</h3>${purged ? '<p class="hint">Deleted after the decision was logged.</p>' : `<div class="thumbs">${list(proof)}</div>`}
      <div class="actions">${actions.join('')}</div></div>
    ${a.history ? `<div class="panel"><h3>History</h3><ul>${await trail(ctx, app.id)}</ul></div>` : ''}`;
  return view(`Application ${app.id}`, 'm-skills', body);
}

const skillAct = fn => async c => {
  const { res, app, a } = await skillContext(c);
  return res ?? fn(c, app, a, `/market/skills/${app.id}`);
};
const lockSkill = (a, p) => (a.all ? ['', []] : [' AND (reviewer_id IS NULL OR reviewer_id=? OR status=\'queued\')', [p.id]]);

const skillStart = skillAct(async (c, app, a, back) => {
  const now = c.ctx.now(), [extra, args] = lockSkill(a, c.p);
  const ok = await change(c.ctx, [`UPDATE skill_applications SET status='reviewing', reviewer_id=?, reviewer_name=?, updated_at=? WHERE id=? AND status IN ('queued','reviewing')${extra}`, [c.p.id, c.p.name, now, app.id, ...args]], [audit(app.id, 'staff', who(c.p), 'application.review_started', null, now)]);
  return done(back, ok ? 'You’re reviewing this application.' : 'Someone else is already reviewing it.', ok ? 'ok' : 'err');
});

const skillApprove = skillAct(async (c, app, a, back) => {
  const { ctx } = c, now = ctx.now(), [extra, args] = lockSkill(a, c.p);
  const ok = await change(ctx, [`UPDATE skill_applications SET status='approved', reviewer_id=?, reviewer_name=?, reviewed_at=?, updated_at=? WHERE id=? AND status IN ('queued','reviewing')${extra}`, [c.p.id, c.p.name, now, now, app.id, ...args]], [audit(app.id, 'staff', who(c.p), 'application.approved', null, now)]);
  if (!ok) return done(back, 'This application was already decided, or someone else is reviewing it.', 'err');
  // The role, the message and the staff log are slow Discord calls: they run in the background. Their state shows on this page,
  // and “Retry assigning role” / “Retry staff log” cover a failure.
  const actor = who(c.p);
  ctx.defer(async () => {
    const role = await grantRole(ctx, app, actor);
    await ctx.db.batch([role.state === 'granted'
      ? userNotice(app.user_discord_id, app.id, 'skill.approved', `You’re now ${skillLabel(app.skill, app.tier)}`, `Your application was approved and the Discord role has been assigned. It will show on your For Hire listings.`, '/marketplace/mine', 'decision', now)
      : userNotice(app.user_discord_id, app.id, 'skill.approved', 'Your skill application was approved', `We’ve approved ${skillLabel(app.skill, app.tier)}, but the Discord role hasn’t been assigned yet. Staff are sorting it out and you’ll be told when it’s done.`, '/marketplace/mine', 'decision', now)]);
    await deliverDms(ctx, app.id).catch(() => {});
    await logAndPurge(ctx, app.id);
  });
  return done(back, 'Approved. The Discord role is being assigned.');
});

const skillReject = skillAct(async (c, app, a, back) => {
  const { ctx } = c, now = ctx.now(), why = reason(c.form), [extra, args] = lockSkill(a, c.p);
  const ok = await change(ctx, [`UPDATE skill_applications SET status='rejected', reviewer_id=?, reviewer_name=?, reviewed_at=?, reject_reason=?, updated_at=? WHERE id=? AND status IN ('queued','reviewing')${extra}`, [c.p.id, c.p.name, now, why, now, app.id, ...args]],
    [audit(app.id, 'staff', who(c.p), 'application.rejected', { reason: why }, now), userNotice(app.user_discord_id, app.id, 'skill.rejected', 'Your skill application wasn’t approved', `${skillLabel(app.skill, app.tier)} was rejected. Reason: ${why} You can apply again.`, '/marketplace/skill', 'decision', now)]);
  if (!ok) return done(back, 'This application was already decided, or someone else is reviewing it.', 'err');
  ctx.defer(async () => { await deliverDms(ctx, app.id).catch(() => {}); await logAndPurge(ctx, app.id); });
  return done(back, 'Rejected. They’re being told why.');
});

const skillRole = skillAct(async (c, app, a, back) => {
  if (!a.all) return forbidden();
  if (app.status !== 'approved' || app.role_state === 'granted') return done(back, 'There’s nothing to retry.', 'err');
  const role = await grantRole(c.ctx, app, who(c.p));
  if (role.state === 'granted') {
    await c.ctx.db.batch([userNotice(app.user_discord_id, app.id, 'skill.role', `You’re now ${skillLabel(app.skill, app.tier)}`, 'Your Discord role has been assigned.', '/marketplace/mine', 'role', c.ctx.now())]);
    await deliverDms(c.ctx, app.id).catch(() => {});
  }
  return done(back, role.state === 'granted' ? 'Role assigned, and they’ve been told.' : role.error, role.state === 'granted' ? 'ok' : 'err');
});

const skillLog = skillAct(async (c, app, a, back) => {
  if (!a.all) return forbidden();
  const log = await logAndPurge(c.ctx, app.id);
  return done(back, log.ok ? 'Posted to the staff log. Uploaded files deleted.' : log.error ?? 'Couldn’t post.', log.ok ? 'ok' : 'err');
});

// --- Private files -----------------------------------------------------------------------------------------------
async function file(c) {
  const a = access(c), { ctx } = c, id = c.params.id;
  if (!/^[a-f0-9]{32}$/.test(id)) return missing();
  let row;
  if (c.params.kind === 'post') {
    if (!a.listings) return forbidden();
    row = await ctx.db.one("SELECT mime_type, data FROM marketplace_post_media WHERE id=? AND kind='image'", [id]);
  } else if (c.params.kind === 'example' || c.params.kind === 'proof') {
    const t = c.params.kind === 'example' ? 'skill_application_examples' : 'skill_application_evidence';
    row = await ctx.db.one(`SELECT e.mime_type, e.data, s.tier FROM ${t} e JOIN skill_applications s ON s.id=e.application_id WHERE e.id=? AND e.kind='image'`, [id]);
    if (row && !tierList(a).includes(Number(row.tier))) return forbidden();
  } else return missing();
  if (!row?.data) return missing();
  return new Response(row.data, { headers: { ...PAGE_HEADERS, 'content-type': row.mime_type, 'content-security-policy': "default-src 'none'; sandbox", 'content-disposition': 'inline' } });
}

// --- History and reports -----------------------------------------------------------------------------------------
async function history(c) {
  const a = access(c);
  if (!a.history) return forbidden();
  const page = pageOf(c);
  const rows = await c.ctx.db.all(`SELECT * FROM (
      SELECT id, 'Listing' kind, title label, user_username who, status, reviewer_name, reviewed_at at, reject_reason why FROM marketplace_posts WHERE reviewed_at IS NOT NULL
      UNION ALL SELECT id, 'Skill', tier || '|' || skill, user_username, status, reviewer_name, reviewed_at, reject_reason FROM skill_applications WHERE reviewed_at IS NOT NULL
    ) ORDER BY at DESC, id LIMIT ? OFFSET ?`, [PER_PAGE, (page - 1) * PER_PAGE]);
  const total = await c.ctx.db.one('SELECT (SELECT COUNT(*) FROM marketplace_posts WHERE reviewed_at IS NOT NULL) + (SELECT COUNT(*) FROM skill_applications WHERE reviewed_at IS NOT NULL) n');
  const label = r => { if (r.kind !== 'Skill') return esc(r.label); const [t, s] = r.label.split('|'); return esc(skillLabel(s, Number(t))); };
  const link = r => (r.kind === 'Skill' ? `/market/skills/${r.id}` : `/market/${r.id.startsWith('MK') ? 'lfd' : 'lfd'}/${r.id}`);
  const body = `<h2>Review history</h2><p class="sub">Every decision, newest first, with who made it.</p>
    ${rows.length ? `<div class="panel flush"><table class="tbl"><thead><tr><th>ID</th><th>What</th><th>Person</th><th>Decision</th><th>Reviewer</th><th>When</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.id)}</td><td>${r.kind === 'Skill' ? label(r) : `<a href="/market/post/${esc(r.id)}">${label(r)}</a>`}</td><td>${esc(r.who)}</td><td>${statusPill(r.status)}</td><td>${esc(r.reviewer_name)}</td><td>${when(r.at)}</td></tr>`).join('')}</tbody></table></div>${pager(c, page, Number(total.n))}` : empty('check', 'No decisions yet', 'Approved and rejected submissions are listed here.')}`;
  return view('Review History', 'm-history', body);
}
/** /market/post/MK-…: the right queue page, whichever type the listing is. */
async function postRedirect(c) {
  if (!access(c).listings || !ID.test(c.params.id)) return forbidden();
  const post = await c.ctx.db.one('SELECT id, type FROM marketplace_posts WHERE id=?', [c.params.id]);
  return post ? done(`/market/${post.type.toLowerCase()}/${post.id}`, null) : missing();
}

async function reports(c) {
  const a = access(c);
  if (!a.history) return forbidden();
  const rows = await c.ctx.db.all(`SELECT r.id, r.post_id, r.reason, r.created_at, p.title, p.status, p.type, p.user_username FROM marketplace_reports r JOIN marketplace_posts p ON p.id=r.post_id WHERE r.status='open' ORDER BY r.created_at LIMIT 100`);
  const body = `<h2>Reports</h2><p class="sub">Reports from the website and from the Report Post button in Discord. Removing a listing closes its reports.</p>
    ${rows.length ? `<div class="panel flush"><table class="tbl"><thead><tr><th>Listing</th><th>Reason</th><th>Sent</th><th></th></tr></thead><tbody>${rows.map(r => `<tr><td><a href="/market/${esc(r.type.toLowerCase())}/${esc(r.post_id)}">${esc(r.title)}</a><br><span class="hint">${esc(r.post_id)} · ${esc(r.user_username)} · ${esc(STATUS_LABEL[r.status])}</span></td><td class="pre">${esc(r.reason)}</td><td>${when(r.created_at)}</td>
      <td><form method="post" action="/market/reports/${r.id}/dismiss" class="inline">${csrfField(c)}<button class="btn sm ghost">Dismiss</button></form></td></tr>`).join('')}</tbody></table></div>` : empty('check', 'No open reports', 'Nothing has been reported.')}`;
  return view('Reports', 'm-reports', body);
}
async function dismiss(c) {
  if (!access(c).history) return forbidden();
  const id = Number(c.params.rid), now = c.ctx.now();
  const r = Number.isInteger(id) && await c.ctx.db.one("SELECT post_id FROM marketplace_reports WHERE id=? AND status='open'", [id]);
  if (!r) return done('/market/reports', 'That report was already handled.', 'err');
  await c.ctx.db.batch([["UPDATE marketplace_reports SET status='dismissed', handled_by=?, handled_by_name=?, handled_at=? WHERE id=? AND status='open'", [c.p.id, c.p.name, now, id]], audit(r.post_id, 'staff', who(c.p), 'report.dismissed', null, now)]);
  return done('/market/reports', 'Report dismissed.');
}

const can = { can: member };
export const routes = [
  ['GET', '/market/skills', can, listSkills], ['GET', '/market/skills/:id', can, showSkill],
  ['POST', '/market/skills/:id/review', can, skillStart], ['POST', '/market/skills/:id/approve', can, skillApprove], ['POST', '/market/skills/:id/reject', can, skillReject],
  ['POST', '/market/skills/:id/role', can, skillRole], ['POST', '/market/skills/:id/log', can, skillLog],
  ['GET', '/market/history', can, history], ['GET', '/market/reports', can, reports], ['POST', '/market/reports/:rid/dismiss', can, dismiss],
  ['GET', '/market/post/:id', can, postRedirect], ['GET', '/market/file/:kind/:id', can, file],
  ['GET', '/market/:type', can, listPosts], ['GET', '/market/:type/:id', can, showPost],
  ['POST', '/market/:type/:id/review', can, startReview], ['POST', '/market/:type/:id/approve', can, approvePost], ['POST', '/market/:type/:id/reject', can, rejectPost],
  ['POST', '/market/:type/:id/publish', can, retryPublish], ['POST', '/market/:type/:id/remove', can, removeListing],
];
