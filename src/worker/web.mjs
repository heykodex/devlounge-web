/** Server-rendered pages and JSON for sign-up, history and modlogs. */
import { currentSession, safeReturn } from './auth.mjs';
import { rankOf } from './permissions.mjs';
import { formatDuration } from './duration.mjs';
import { RECORD_ID } from './util.mjs';

export const stamp = ts => `${new Date(ts * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const VISIBLE = "('active','expired','revoked')";
const NOUN = { warn: 'Warning', mute: 'Mute', ban: 'Ban' };
const STATUS = { active: 'Active', expired: 'Expired', revoked: 'Lifted' };
const PER_PAGE = 10;

export const statusOf = (r, now) => (r.status === 'active' && r.expires_at && r.expires_at <= now ? 'expired' : r.status);
const time = ts => `<time datetime="${new Date(ts * 1000).toISOString()}">${stamp(ts)}</time>`;
export const avatarUrl = (id, hash) => /^(a_)?[a-f0-9]{8,}$/.test(hash ?? '')
  ? `https://cdn.discordapp.com/avatars/${id}/${hash}.png?size=128`
  : `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(id) >> 22n) % 6}.png`;
const durationText = r => r.action === 'warn' ? 'Not applicable' : r.action === 'ban' ? (r.duration_seconds == null ? 'Permanent' : `Temporary: ${formatDuration(r.duration_seconds, r.action)}`) : formatDuration(r.duration_seconds, r.action);
const badges = (r, now) => `<span class="tag tag-${r.action}">${NOUN[r.action]}</span> <span class="tag tag-${statusOf(r, now)}">${STATUS[statusOf(r, now)]}</span>`;

export const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'none'; style-src 'self'; font-src 'self'; script-src 'self'; img-src 'self' data: https://cdn.discordapp.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-robots-tag': 'noindex, nofollow, noarchive',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'strict-transport-security': 'max-age=31536000',
};

export async function page(ctx, title, content, { status = 200, session = null } = {}) {
  let html = (await ctx.shell()).replace('<!--APP-TITLE-->', () => esc(title)).replace('<!--APP-CONTENT-->', () => content);
  if (session) html = html.replace('data-account>Sign up</a>', 'data-account>My history</a>');
  return new Response(html, { status, headers: { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8' } });
}

/** Lets search engines list a page, which they may not by default. Never for a listing, a portfolio or anything else with a member's name. */
export async function forSearch(ctx, res, path, description = '') {
  if (res.status !== 200) return res;
  const url = esc(`${ctx.config.siteUrl}${path}`), html = (await res.text()).replace('<meta name="robots" content="noindex, nofollow">',
    () => `<link rel="canonical" href="${url}">${description ? `\n<meta name="description" content="${esc(description)}">` : ''}`);
  const headers = new Headers(res.headers);
  headers.delete('x-robots-tag');
  return new Response(html, { status: 200, headers });
}

/** The DevLounge mascot, for a bit of fun. Only decoration, and never on a page about a ban or another punishment. */
const MASCOT = { shock: [149, 157], happy: [149, 158], think: [137, 156], stars: [148, 152], heart: [135, 143], fire: [139, 151], win: [135, 137] };
export const mascot = mood => `<img class="mascot" src="/assets/mascot-${mood}.webp" width="${MASCOT[mood][0]}" height="${MASCOT[mood][1]}" alt="">`;

export const message = (ctx, status, heading, text, action = '<a class="btn" href="/">Back to DevLounge</a>', pal = '') =>
  page(ctx, heading, `<div class="center panel-msg">${pal}<h1>${esc(heading)}</h1><p>${esc(text)}</p>${action}</div>`, { status });
export const notFound = ctx => message(ctx, 404, 'Nothing here', 'That page doesn’t exist, or you don’t have access to it.', undefined, mascot('shock'));

export async function signupPage(ctx, request, url) {
  const back = safeReturn(url.searchParams.get('return'));
  if (await currentSession(ctx, request)) return new Response(null, { status: 303, headers: { location: back } });
  return page(ctx, 'Sign up', `<div class="center panel-msg">${mascot('happy')}<h1>Join DevLounge</h1>
    <p>Sign up or log in with your Discord account. We only read your Discord ID, username and avatar.</p>
    <a class="btn btn-lg" href="/auth/discord?return=${encodeURIComponent(back)}">Continue with Discord</a>
    <p class="fine">By continuing you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</p></div>`);
}

/** The signed-in member's own records. The Discord ID comes from the session and nowhere else. */
async function ownRecords(ctx, session, pageNumber) {
  const [counts, rows] = await Promise.all([
    ctx.db.one(`SELECT COUNT(*) AS n FROM moderation_records WHERE target_discord_id=? AND status IN ${VISIBLE}`, [session.discord_id]),
    ctx.db.all(`SELECT id, action, reason, duration_seconds, issued_at, expires_at, status FROM moderation_records
      WHERE target_discord_id=? AND status IN ${VISIBLE} ORDER BY issued_at DESC, id LIMIT ? OFFSET ?`, [session.discord_id, PER_PAGE, (pageNumber - 1) * PER_PAGE]),
  ]);
  return { total: Number(counts.n), rows };
}
const pageNumber = url => Math.min(1000, Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1));

export async function historyApi(ctx, request, url) {
  const session = await currentSession(ctx, request);
  if (!session) return Response.json({ error: 'Sign in first.' }, { status: 401, headers: SECURITY_HEADERS });
  const { total, rows } = await ownRecords(ctx, session, pageNumber(url));
  return Response.json({
    total, page: pageNumber(url),
    records: rows.map(r => ({ id: r.id, action: r.action, reason: r.reason, duration_seconds: r.duration_seconds, issued_at: r.issued_at, expires_at: r.expires_at, status: statusOf(r, ctx.now()), url: `${ctx.config.siteUrl}/modlogs/${r.id}` })),
  }, { headers: SECURITY_HEADERS });
}

export async function historyPage(ctx, request, url) {
  const session = await currentSession(ctx, request);
  if (!session) return new Response(null, { status: 303, headers: { location: '/signup?return=/history', 'cache-control': 'no-store' } });
  const current = pageNumber(url), now = ctx.now();
  const { total, rows } = await ownRecords(ctx, session, current);
  const list = rows.map(r => `<li><a href="/modlogs/${r.id}"><div>${badges(r, now)}</div><p>${esc(r.reason)}</p>
    <small>${time(r.issued_at)}${r.action === 'warn' ? '' : ` · ${esc(durationText(r))}`}</small></a></li>`).join('');
  const pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const pager = pages > 1 ? `<nav class="pager" aria-label="Pages">${current > 1 ? `<a href="/history?page=${current - 1}">Newer</a>` : '<span></span>'}<span>Page ${current} of ${pages}</span>${current < pages ? `<a href="/history?page=${current + 1}">Older</a>` : '<span></span>'}</nav>` : '';
  return page(ctx, 'My Moderation History', `
    <div class="who"><img src="${avatarUrl(session.discord_id, session.avatar)}" width="56" height="56" alt=""><b>${esc(session.username)}</b>
      <form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${session.csrf_token}"><button class="link-btn">Sign out</button></form></div>
    <h1>My Moderation History</h1>
    ${total ? `<ul class="records">${list}</ul>${pager}` : '<div class="clear"><p><b>You’re all clear.</b> No moderation records to display.</p></div>'}`, { session });
}

/** Live guild membership and rank for the person browsing. */
async function staffRank(ctx, session) {
  if (!session) return 0;
  const member = await ctx.discord.getMember(ctx.config.guildId, session.discord_id).catch(() => null);
  return member ? rankOf(ctx.db, ctx.config, session.discord_id, member.roles) : 0;
}

export async function modlogPage(ctx, request, id) {
  if (!RECORD_ID.test(id)) return notFound(ctx);
  const session = await currentSession(ctx, request);
  const record = await ctx.db.one('SELECT * FROM moderation_records WHERE id=?', [id]);
  const rank = await staffRank(ctx, session);
  if (!record || (!rank && !['active', 'expired', 'revoked'].includes(record.status))) return notFound(ctx);
  const now = ctx.now();
  const evidence = await ctx.db.all(`SELECT id, kind, url, filename, mime_type, size_bytes, created_at, removed_at FROM moderation_evidence
    WHERE record_id=? ${rank ? '' : 'AND removed_at IS NULL'} ORDER BY created_at, rowid`, [id]);
  let number = 0;
  const evidenceHtml = evidence.map(e => {
    const label = e.removed_at ? 'Removed (staff only)' : `#${++number}`;
    const body = e.kind === 'image'
      ? `<a href="/modlogs/${id}/evidence/${e.id}"><img src="/modlogs/${id}/evidence/${e.id}" alt="Evidence: ${esc(e.filename)}" loading="lazy"></a><figcaption>${label} · ${esc(e.filename)} · ${Math.ceil(e.size_bytes / 1024)} KB · ${time(e.created_at)}</figcaption>`
      : `<a class="ext" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer nofollow ugc">${esc(e.url)}</a><figcaption>${label} · External link · ${time(e.created_at)}</figcaption>`;
    return `<figure>${body}</figure>`;
  }).join('');

  let staffHtml = '';
  if (rank) {
    const [notes, edits] = await Promise.all([
      ctx.db.all('SELECT * FROM moderation_notes WHERE record_id=? OR target_discord_id=? ORDER BY created_at DESC LIMIT 50', [id, record.target_discord_id]),
      ctx.db.all('SELECT * FROM moderation_edits WHERE record_id=? ORDER BY created_at DESC LIMIT 100', [id]),
    ]);
    const changes = json => Object.entries(JSON.parse(json)).map(([k, v]) => `${esc(k)}: ${esc(v.from ?? '—')} → ${esc(v.to ?? '—')}`).join('<br>');
    staffHtml = `<section class="staff" aria-label="Staff only"><h2>Staff only</h2>
      <h3>Internal notes on this member</h3>${notes.map(n => `<blockquote><p>${esc(n.body)}</p><small>${esc(n.author_username)} · ${time(n.created_at)}</small></blockquote>`).join('') || '<p>No notes.</p>'}
      <h3>Edit history</h3>${edits.map(e => `<blockquote><p>${changes(e.changes)}</p><small>${esc(e.editor_username)} · ${time(e.created_at)}${e.edit_reason ? ` · ${esc(e.edit_reason)}` : ''}</small></blockquote>`).join('') || '<p>Never edited.</p>'}</section>`;
  }

  const rows = [
    ['Action', NOUN[record.action]],
    ['Status', record.status === 'pending' ? 'Pending' : record.status === 'failed' ? 'Failed' : STATUS[statusOf(record, now)]],
    ['Duration', esc(durationText(record))],
    ['Issued', time(record.issued_at)],
    ...(record.expires_at ? [[record.expires_at <= now ? 'Expired' : 'Expires', time(record.expires_at)]] : []),
    ['Moderator', esc(record.moderator_username)],
    ['Last edited', record.edited_at ? time(record.edited_at) : 'Never'],
    ['Modlog ID', `<code>${id}</code>`],
  ];
  return page(ctx, `${NOUN[record.action]} modlog`, `
    <article class="modlog modlog-${record.action}">
      <header><img src="${avatarUrl(record.target_discord_id, record.target_avatar)}" width="84" height="84" alt="">
        <div><h1>${esc(record.target_username)}</h1>${['active', 'expired', 'revoked'].includes(record.status) ? badges(record, now) : ''}</div></header>
      <h2>Reason</h2><p class="reason">${esc(record.reason)}</p>
      <dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
      <h2>Evidence</h2><div class="evidence">${evidenceHtml || '<p>No evidence attached.</p>'}</div>
      ${staffHtml}
    </article>`, { session });
}

export async function evidenceFile(ctx, request, recordId, evidenceId) {
  if (!RECORD_ID.test(recordId) || !RECORD_ID.test(evidenceId)) return notFound(ctx);
  const item = await ctx.db.one(
    `SELECT e.data, e.mime_type, e.filename, e.removed_at, r.status FROM moderation_evidence e JOIN moderation_records r ON r.id=e.record_id
     WHERE e.id=? AND e.record_id=? AND e.kind='image'`, [evidenceId, recordId]);
  if (!item) return notFound(ctx);
  if (item.removed_at || !['active', 'expired', 'revoked'].includes(item.status)) {
    if (!(await staffRank(ctx, await currentSession(ctx, request)))) return notFound(ctx);
  }
  return new Response(new Uint8Array(item.data), {
    headers: {
      ...SECURITY_HEADERS,
      'content-security-policy': "default-src 'none'; sandbox",
      'content-type': item.mime_type,
      'content-disposition': `inline; filename="${item.filename.replace(/[^\w .-]/g, '_')}"`,
      'cross-origin-resource-policy': 'same-origin',
    },
  });
}
