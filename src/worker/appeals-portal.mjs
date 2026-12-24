/** appeal.devlounge.cc: members sign in with Discord, appeal their own warnings, mutes and bans, and talk to the moderators. */
import { randomId, sha256, fromOwnSite, UserError, RECORD_ID } from './util.mjs';
import { cookies, cookie, redirect, upsertUser } from './auth.mjs';
import { esc, avatarUrl, stamp, statusOf } from './web.mjs';
import { durationText } from './staff-moderator.mjs';
import { CATEGORIES, STATUS_LABEL, TICKET_ID, MAX, newTicketId, audit, systemMessage, userNotice, staffNotice, moderatorNotices, channelPing, change } from './appeals-data.mjs';

export const APPEAL_COOKIE = '__Host-appeal_session';
const STATE_COOKIE = '__Host-appeal_state';
const TTL = 14 * 86400;
const DAY = 86400;

/** The only static files served on the appeal host. */
export const APPEAL_STATIC = new Set(['/appeals.css', '/appeals.js', '/assets/logo.webp', '/assets/favicon.png', '/assets/font.woff2']);

export function appealOrigin(env) {
  try {
    if (env.APPEAL_URL) return new URL(env.APPEAL_URL).origin;
    const site = new URL(env.SITE_URL);
    return `${site.protocol}//appeal.${site.host}`;
  } catch { return null; }
}

const HEADERS = {
  'content-security-policy': "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self' data: https://cdn.discordapp.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-robots-tag': 'noindex, nofollow, noarchive', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'strict-transport-security': 'max-age=31536000',
};
const clear = name => cookie(name, '', 0);
const FLASH = '__Host-appeal_flash';
const SAFE_RETURN = /^\/(my-appeals|appeal\/(warn|mute|ban)(\/[a-f0-9]{32})?|ticket\/AP-[A-HJ-NP-Z2-9]{8})$/;
const safeReturn = p => (SAFE_RETURN.test(p ?? '') ? p : '/');

// --- Page shell --------------------------------------------------------------------------------------------
const ok = text => ({ t: 'ok', m: text }), bad = text => ({ t: 'err', m: text });
function takeFlash(request) {
  try { const raw = cookies(request)[FLASH]; if (!raw) return null; const f = JSON.parse(decodeURIComponent(raw)); return f?.m ? { t: f.t === 'err' ? 'err' : 'ok', m: String(f.m).slice(0, 300) } : null; } catch { return null; }
}
const flashCookie = f => cookie(FLASH, encodeURIComponent(JSON.stringify(f)), 30);
const go = (path, flash, extra = []) => redirect(path, [...(flash ? [flashCookie(flash)] : []), ...extra]);

function html(c, title, body, { status = 200, setCookies = [], script = false } = {}) {
  const { who, flash, unread } = c;
  const nav = who
    ? `<nav class="nav" aria-label="Appeals"><a href="/"${c.active === 'home' ? ' aria-current="page"' : ''}>Appeal</a><a href="/my-appeals"${c.active === 'mine' ? ' aria-current="page"' : ''}>My appeals${unread ? `<span class="count">${unread}</span>` : ''}</a></nav>
       <div class="me"><img src="${esc(who.avatarUrl)}" width="28" height="28" alt=""><span>${esc(who.username)}</span><form method="post" action="/auth/logout"><input type="hidden" name="csrf" value="${esc(who.csrf)}"><button class="link" type="submit">Sign out</button></form></div>`
    : `<span></span><a class="btn sm" href="/auth/discord">Sign in with Discord</a>`;
  const headers = new Headers({ ...HEADERS, 'content-type': 'text/html; charset=utf-8' });
  setCookies.forEach(x => headers.append('set-cookie', x));
  if (flash) headers.append('set-cookie', clear(FLASH));
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#0c0d10"><meta name="robots" content="noindex, nofollow">
<title>${esc(title)} | DevLounge Appeals</title><link rel="icon" href="/assets/favicon.png" type="image/png"><link rel="stylesheet" href="/appeals.css">${script ? '<script src="/appeals.js" defer></script>' : ''}</head>
<body><header class="top"><a class="brand" href="/"><img src="/assets/logo.webp" width="34" height="30" alt=""><span>DevLounge <b>Appeals</b></span></a>${nav}</header>
<main class="wrap">${body}</main>
<footer class="foot">Appeals are read by DevLounge moderators only. <a href="__SITE__/privacy">Privacy</a></footer>
${flash ? `<div class="toast${flash.t === 'err' ? ' err' : ''}" role="status">${esc(flash.m)}</div>` : ''}</body></html>`.replaceAll('__SITE__', esc(c.ctx.config.siteUrl)), { status, headers });
}
const message = (c, status, title, text, action = '<a class="btn" href="/">Back to appeals</a>') =>
  html(c, title, `<section class="narrow center"><h1>${esc(title)}</h1><p class="lede">${esc(text)}</p>${action}</section>`, { status });
const notFound = c => message(c, 404, 'Nothing here', 'That page doesn’t exist, or it isn’t yours to open.');

const pill = (text, tone = '') => `<span class="pill ${tone}">${esc(text)}</span>`;
const TONE = { open: 'info', claimed: 'info', awaiting_user: 'warn', awaiting_staff: 'info', closed: '' };
const statusPill = s => pill(STATUS_LABEL[s] ?? s, TONE[s]);
const ACTION_STATE = { active: ['Active', 'warn'], expired: ['Expired', ''], revoked: ['Lifted', 'ok'] };
const actionPill = (r, now) => { const [label, tone] = ACTION_STATE[statusOf(r, now)] ?? ['—', '']; return pill(label, tone); };
const day = ts => esc(new Date(ts * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
const csrf = c => `<input type="hidden" name="csrf" value="${esc(c.who.csrf)}">`;

// --- Sign in ---------------------------------------------------------------------------------------------
async function start(ctx, url) {
  const state = randomId(32);
  await ctx.db.exec('INSERT INTO oauth_states (state_hash, return_to, expires_at, audience) VALUES (?,?,?,?)', [await sha256(state), safeReturn(url.searchParams.get('return')), ctx.now() + 600, 'appeal']);
  const authorize = new URL('https://discord.com/oauth2/authorize');
  authorize.search = new URLSearchParams({ client_id: ctx.config.appId, response_type: 'code', scope: 'identify', state, redirect_uri: `${ctx.config.appealUrl}/auth/callback` });
  return redirect(authorize.href, [cookie(STATE_COOKIE, state, 600)]);
}

async function callback(ctx, request, url) {
  const c = { ctx, who: null };
  const fail = text => html(c, 'Sign-in failed', `<section class="narrow center"><h1>Sign-in didn’t work</h1><p class="lede">${esc(text)}</p><a class="btn" href="/auth/discord">Try again</a></section>`, { status: 400, setCookies: [clear(STATE_COOKIE)] });
  const state = url.searchParams.get('state'), code = url.searchParams.get('code');
  if (url.searchParams.get('error')) return fail('Sign-in was cancelled.');
  if (!state || !code || state !== cookies(request)[STATE_COOKIE]) return fail('That sign-in link doesn’t match this browser. Please start again.');
  const saved = await ctx.db.one("DELETE FROM oauth_states WHERE state_hash=? AND audience='appeal' AND expires_at>? RETURNING return_to", [await sha256(state), ctx.now()]);
  if (!saved) return fail('That sign-in attempt expired. Please start again.');
  let me;
  try {
    const tokenRes = await ctx.fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: ctx.config.appId, client_secret: ctx.config.clientSecret, grant_type: 'authorization_code', code, redirect_uri: `${ctx.config.appealUrl}/auth/callback` }),
    });
    if (!tokenRes.ok) return fail('Discord didn’t accept the sign-in. Please try again.');
    const { access_token: accessToken } = await tokenRes.json();
    const meRes = await ctx.fetch('https://discord.com/api/v10/users/@me', { headers: { authorization: `Bearer ${accessToken}` } });
    if (!meRes.ok) return fail('Discord didn’t return your account. Please try again.');
    me = await meRes.json();
    await ctx.fetch('https://discord.com/api/v10/oauth2/token/revoke', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: ctx.config.appId, client_secret: ctx.config.clientSecret, token: accessToken, token_type_hint: 'access_token' }),
    }).catch(() => {});
  } catch (e) { console.error('appeal login failed', e.message); return fail('Discord isn’t responding. Please try again.'); }
  if (!/^\d{5,25}$/.test(me.id ?? '')) return fail('Discord returned an unexpected account.');

  const now = ctx.now(), token = randomId(32), old = cookies(request)[APPEAL_COOKIE];
  await ctx.db.batch([
    ...upsertUser({ id: me.id, username: me.username, avatar: me.avatar }, now),
    ['DELETE FROM appeal_sessions WHERE token_hash=?', [/^[a-f0-9]{64}$/.test(old ?? '') ? await sha256(old) : '']],
    ['INSERT INTO appeal_sessions (token_hash, user_id, csrf_token, created_at, expires_at) SELECT ?, id, ?, ?, ? FROM users WHERE discord_id=?', [await sha256(token), randomId(), now, now + TTL, me.id]],
  ]);
  return redirect(saved.return_to, [cookie(APPEAL_COOKIE, token, TTL), clear(STATE_COOKIE)]);
}

async function authorize(ctx, request) {
  const token = cookies(request)[APPEAL_COOKIE];
  if (!/^[a-f0-9]{64}$/.test(token ?? '')) return null;
  const s = await ctx.db.one(`SELECT s.csrf_token, u.discord_id, u.username, u.avatar FROM appeal_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`, [await sha256(token), ctx.now()]);
  return s && { id: s.discord_id, username: s.username, csrf: s.csrf_token, avatarUrl: avatarUrl(s.discord_id, s.avatar) };
}

// --- Appeals ---------------------------------------------------------------------------------------------
const recordsFor = (ctx, who, category) => ctx.db.all(
  `SELECT r.id, r.action, r.reason, r.duration_seconds, r.issued_at, r.expires_at, r.status, t.id AS ticket_id, t.status AS ticket_status
   FROM moderation_records r LEFT JOIN appeal_tickets t ON t.record_id=r.id
   WHERE r.target_discord_id=? AND r.action=? AND r.status IN ('active','expired') ORDER BY r.issued_at DESC, r.id LIMIT 50`, [who.id, category]);

/** A record this member may appeal: theirs, the right kind, not already lifted, never appealed before. */
async function eligible(ctx, who, category, recordId) {
  if (!CATEGORIES[category] || !RECORD_ID.test(recordId ?? '')) return null;
  return (await recordsFor(ctx, who, category)).find(r => r.id === recordId) ?? null;
}
const recordCard = (r, now) => `<dl class="facts"><div><dt>Action</dt><dd>${esc(CATEGORIES[r.action].label)} ${actionPill(r, now)}</dd></div>
  <div><dt>Issued</dt><dd>${day(r.issued_at)}</dd></div>${r.action === 'warn' ? '' : `<div><dt>Length</dt><dd>${esc(durationText(r))}</dd></div>`}
  <div class="wide"><dt>Reason given</dt><dd class="prose">${esc(r.reason)}</dd></div></dl>`;

async function home(c) {
  const { ctx, who } = c;
  const counts = who ? Object.fromEntries(await Promise.all(Object.keys(CATEGORIES).map(async k => [k, (await recordsFor(ctx, who, k)).filter(r => !r.ticket_id).length]))) : null;
  const cards = Object.values(CATEGORIES).map(k => `<a class="card" href="/appeal/${k.slug}"><h3>${esc(k.label)} appeal</h3>
    <p>${{ warn: 'Ask for a warning on your record to be reviewed.', mute: 'Ask for a mute to be reviewed.', ban: 'Ask for a ban to be reviewed.' }[k.slug]}</p>
    ${counts ? `<span class="hint">${counts[k.slug] ? `${counts[k.slug]} you can appeal` : 'Nothing to appeal'}</span>` : '<span class="hint">Sign in to see yours</span>'}</a>`).join('');
  return html(c, 'Appeal a moderation action', `<section class="hero"><h1>Think a moderation action was a mistake?</h1>
    <p class="lede">Ask the DevLounge moderation team to take another look. You can appeal a warning, a mute or a ban that was issued to your own account.</p>
    ${who ? '' : '<a class="btn" href="/auth/discord">Sign in with Discord</a>'}</section>
  <div class="cards">${cards}</div>
  <section class="steps"><h2>How it works</h2><ol>
    <li><b>Choose the action.</b> You’ll see the moderation actions on your account that can still be appealed.</li>
    <li><b>Tell us what happened.</b> Explain why you think it should be reviewed, and add evidence if you have it.</li>
    <li><b>A moderator reviews it.</b> They may ask you questions in your ticket. We message you on Discord when something changes.</li>
    <li><b>You get a decision.</b> Accepted or rejected, with an explanation. Each action can be appealed once.</li></ol></section>`, { setCookies: [] });
}

async function category(c, cat) {
  const { ctx, who } = c, info = CATEGORIES[cat];
  if (!info) return notFound(c);
  const rows = await recordsFor(ctx, who, cat), now = ctx.now();
  const list = rows.length ? `<ul class="rows">${rows.map(r => `<li class="panel">${recordCard(r, now)}<div class="actions">${r.ticket_id
    ? `<a class="btn ghost sm" href="/ticket/${esc(r.ticket_id)}">View ticket ${esc(r.ticket_id)}</a>${statusPill(r.ticket_status)}`
    : `<a class="btn sm" href="/appeal/${cat}/${esc(r.id)}">Appeal this ${esc(info.label.toLowerCase())}</a>`}</div></li>`).join('')}</ul>`
    : `<div class="empty"><h3>No ${esc(info.plural.toLowerCase())} to appeal</h3><p>There’s no active or expired ${esc(info.label.toLowerCase())} on your account. If you expected one, make sure you’re signed in with the Discord account it was issued to.</p><a class="btn ghost sm" href="/">Back</a></div>`;
  return html(c, `${info.label} appeals`, `<p class="crumb"><a href="/">Appeals</a></p><h1>${esc(info.label)} appeals</h1><p class="lede">Choose the ${esc(info.label.toLowerCase())} you want reviewed.</p>${list}`);
}

async function form(c, cat, recordId) {
  const r = await eligible(c.ctx, c.who, cat, recordId);
  if (!r) return notFound(c);
  if (r.ticket_id) return go(`/ticket/${r.ticket_id}`, ok('You’ve already appealed this action. Here’s your ticket.'));
  const f = c.draft ?? {};
  return html(c, `Appeal a ${CATEGORIES[cat].label.toLowerCase()}`, `<p class="crumb"><a href="/appeal/${cat}">${esc(CATEGORIES[cat].plural)}</a></p><h1>Appeal this ${esc(CATEGORIES[cat].label.toLowerCase())}</h1>
  <div class="panel">${recordCard(r, c.ctx.now())}</div>
  <form class="stack" method="post" action="/appeal/${cat}/${esc(r.id)}" enctype="multipart/form-data">${csrf(c)}
    <label>Why should this be reviewed?<span class="hint">Be specific and honest. A moderator will read this.</span>
      <textarea name="reason" rows="6" minlength="20" maxlength="${MAX.reason}" required>${esc(f.reason)}</textarea></label>
    <label>Anything else we should know? <span class="opt">Optional</span>
      <textarea name="context" rows="3" maxlength="${MAX.context}">${esc(f.context)}</textarea></label>
    <fieldset><legend>Evidence <span class="opt">Optional</span></legend>
      <label>Links<span class="hint">One per line, up to ${MAX.links}. Must start with https://</span><textarea name="evidence_links" rows="3">${esc(f.links)}</textarea></label>
      <label>Images<span class="hint">Up to ${MAX.images} images (PNG, JPEG, WebP or GIF), ${MAX.imageBytes / 1048576} MB each. They’re stored with your ticket.</span><input type="file" name="images" accept="image/png,image/jpeg,image/webp,image/gif" multiple></label></fieldset>
    <p class="hint">Each moderation action can be appealed once, and you can’t edit an appeal after sending it.</p>
    <div><button class="btn" type="submit">Submit appeal</button></div></form>`);
}

const sniff = b => (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png'
  : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
  : b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 ? 'image/gif'
  : b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 ? 'image/webp' : null);
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

export function text(form, key, label, { max, min = 1, optional = false }) {
  const value = String(form.get(key) ?? '').replace(/\r\n?/g, '\n').trim();
  if (!value && optional) return '';
  if (value.length < min) throw new UserError(min > 1 ? `${label} needs at least ${min} characters.` : `${label} is required.`);
  if (value.length > max) throw new UserError(`${label} must be ${max} characters or fewer.`);
  return value;
}

async function evidenceFrom(form, ticketId, now) {
  const links = [...new Set(String(form.get('evidence_links') ?? '').split('\n').map(s => s.trim()).filter(Boolean))];
  if (links.length > MAX.links) throw new UserError(`Add up to ${MAX.links} evidence links.`);
  const rows = links.map(raw => {
    let u;
    try { u = new URL(raw); } catch { throw new UserError(`“${raw.slice(0, 60)}” isn’t a full link. Links must start with https://`); }
    if (u.protocol !== 'https:' || u.username || u.password || raw.length > 500) throw new UserError('Evidence links must start with https:// and be under 500 characters.');
    return ['INSERT INTO appeal_evidence (id, ticket_id, kind, url, created_at) VALUES (?,?,?,?,?)', [randomId(), ticketId, 'link', u.href, now]];
  });
  const files = form.getAll('images').filter(f => typeof f !== 'string' && f.size > 0);
  if (files.length > MAX.images) throw new UserError(`Add up to ${MAX.images} images.`);
  let total = 0;
  for (const [i, f] of files.entries()) {
    if (f.size > MAX.imageBytes) throw new UserError(`${String(f.name || 'An image').slice(0, 60)} is over ${MAX.imageBytes / 1048576} MB.`);
    if ((total += f.size) > MAX.totalBytes) throw new UserError('Images can add up to 8 MB in total.');
    const bytes = new Uint8Array(await f.arrayBuffer()), mime = sniff(bytes);
    if (!mime) throw new UserError('Images must be PNG, JPEG, WebP or GIF files.');
    rows.push(['INSERT INTO appeal_evidence (id, ticket_id, kind, filename, mime_type, size_bytes, data, created_at) VALUES (?,?,?,?,?,?,?,?)', [randomId(), ticketId, 'image', `evidence-${i + 1}.${EXT[mime]}`, mime, bytes.length, bytes, now]]);
  }
  return rows;
}

async function submit(c, cat, recordId) {
  const { ctx, who, form: f } = c;
  const r = await eligible(ctx, who, cat, recordId);
  if (!r) return notFound(c);
  if (r.ticket_id) return go(`/ticket/${r.ticket_id}`, ok('You’ve already appealed this action.'));
  const recent = await ctx.db.one('SELECT COUNT(*) n FROM appeal_tickets WHERE user_discord_id=? AND created_at>?', [who.id, ctx.now() - 3600]);
  if (Number(recent.n) >= 3) throw new UserError('You’ve sent several appeals in the last hour. Please wait a little before sending another.');

  let reason, context, links = String(f.get('evidence_links') ?? '');
  try {
    reason = text(f, 'reason', 'Your explanation', { max: MAX.reason, min: 20 });
    context = text(f, 'context', 'Extra context', { max: MAX.context, optional: true });
  } catch (e) { if (e instanceof UserError) { c.draft = { reason: String(f.get('reason') ?? ''), context: String(f.get('context') ?? ''), links }; c.flash = bad(e.message); return form(c, cat, recordId); } throw e; }

  const now = ctx.now(), actor = { id: who.id, name: who.username };
  for (let attempt = 0; attempt < 3; attempt++) {
    const id = newTicketId();
    let evidence;
    try { evidence = await evidenceFrom(f, id, now); }
    catch (e) { if (e instanceof UserError) { c.draft = { reason, context, links }; c.flash = bad(e.message); return form(c, cat, recordId); } throw e; }
    const ticket = { id, user_discord_id: who.id };
    const staff = await moderatorNotices(ctx, ticket, 'appeal.new', `New ${CATEGORIES[cat].label.toLowerCase()} appeal`, `${who.username} appealed a ${CATEGORIES[cat].label.toLowerCase()}. Ticket ${id}.`, 'new', now);
    try {
      await ctx.db.batch([
        ['INSERT INTO appeal_tickets (id, record_id, category, user_discord_id, user_username, status, reason, context, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [id, r.id, cat, who.id, who.username, 'open', reason, context, now, now]],
        ...evidence,
        audit(id, 'user', actor, 'ticket.created', { record: r.id, category: cat, evidence: evidence.length }, now),
        userNotice(ticket, 'appeal.received', 'We got your appeal', `Your ${CATEGORIES[cat].label.toLowerCase()} appeal was submitted. A moderator will review it.`, 'created', now),
        ...staff,
      ]);
    } catch (e) {
      if (!/UNIQUE constraint failed: appeal_tickets\.(record_id|id)/.test(e.message)) throw e;
      const existing = await ctx.db.one('SELECT id FROM appeal_tickets WHERE record_id=?', [r.id]);
      if (existing) return go(`/ticket/${existing.id}`, ok('You’ve already appealed this action.'));
      continue; // a ticket ID collision, which is astronomically rare: try another ID
    }
    await channelPing(ctx, `New ${CATEGORIES[cat].label.toLowerCase()} appeal: ${id}. Review it in the staff portal.`);
    return go(`/ticket/${id}?new=1`, ok('Appeal submitted.'));
  }
  throw new Error('could not allocate a ticket id');
}

async function mine(c) {
  const { ctx, who } = c;
  const rows = await ctx.db.all(
    `SELECT t.id, t.category, t.status, t.created_at, t.updated_at, t.decision,
       (SELECT COUNT(*) FROM appeal_notifications n WHERE n.ticket_id=t.id AND n.read_at IS NULL) AS unread
     FROM appeal_tickets t WHERE t.user_discord_id=? ORDER BY t.updated_at DESC, t.id LIMIT 100`, [who.id]);
  const list = rows.length ? `<ul class="rows">${rows.map(t => `<li><a class="panel row" href="/ticket/${esc(t.id)}"><span><b>${esc(t.id)}</b> <span class="dim">${esc(CATEGORIES[t.category].label)} appeal</span><br>
      <span class="dim">Sent ${day(t.created_at)} · updated ${esc(stamp(t.updated_at))}</span></span>
      <span class="right">${t.unread ? `<span class="count">${t.unread} new</span>` : ''}${t.decision ? pill(t.decision === 'accepted' ? 'Accepted' : 'Rejected', t.decision === 'accepted' ? 'ok' : 'bad') : ''}${statusPill(t.status)}</span></a></li>`).join('')}</ul>`
    : '<div class="empty"><h3>No appeals yet</h3><p>When you appeal a warning, mute or ban, it’ll show up here with every reply from the moderators.</p><a class="btn sm" href="/">Start an appeal</a></div>';
  return html(c, 'My appeals', `<h1>My appeals</h1>${list}`);
}

// --- A ticket ---------------------------------------------------------------------------------------------
export const bubble = m => `<li class="msg ${esc(m.author_type)}" data-id="${m.id}"><div class="who"><b>${m.author_type === 'user' ? 'You' : 'DevLounge Moderation'}</b><time>${esc(stamp(m.created_at))}</time></div><div class="body">${esc(m.body)}</div></li>`;

async function loadOwn(ctx, who, id) {
  if (!TICKET_ID.test(id ?? '')) return null;
  // Someone else's ticket is indistinguishable from one that doesn't exist.
  return ctx.db.one('SELECT * FROM appeal_tickets WHERE id=? AND user_discord_id=?', [id, who.id]);
}

async function ticketPage(c, id) {
  const { ctx, who } = c;
  const t = await loadOwn(ctx, who, id);
  if (!t) return notFound(c);
  const [record, evidence, messages, decision] = await Promise.all([
    ctx.db.one('SELECT id, action, reason, duration_seconds, issued_at, expires_at, status FROM moderation_records WHERE id=?', [t.record_id]),
    ctx.db.all('SELECT id, kind, url, filename FROM appeal_evidence WHERE ticket_id=? ORDER BY created_at, id', [t.id]),
    ctx.db.all('SELECT id, author_type, body, created_at FROM appeal_messages WHERE ticket_id=? ORDER BY id', [t.id]),
    ctx.db.one('SELECT decision, outcome, explanation, at FROM appeal_decisions WHERE ticket_id=? ORDER BY id DESC LIMIT 1', [t.id]),
  ]);
  await ctx.db.exec('UPDATE appeal_notifications SET read_at=? WHERE ticket_id=? AND user_discord_id=? AND read_at IS NULL', [ctx.now(), t.id, who.id]);
  c.unread = 0;
  const lastId = messages.at(-1)?.id ?? 0;
  const banner = t.decision && decision ? `<div class="banner ${decision.decision === 'accepted' ? 'ok' : 'bad'}"><b>Appeal ${decision.decision === 'accepted' ? 'accepted' : 'rejected'}</b>
    <p>${decision.outcome === 'removed' ? `Your ${esc(CATEGORIES[t.category].label.toLowerCase())} has been removed.` : decision.decision === 'accepted' ? 'The moderators accepted your appeal.' : 'The moderators decided not to change this action.'}</p>${decision.explanation ? `<p class="prose">${esc(decision.explanation)}</p>` : ''}</div>` : '';
  const composer = t.status === 'closed'
    ? `<p class="closed-note">This ticket is closed, so you can’t reply.${t.close_message ? ` <span class="prose">${esc(t.close_message)}</span>` : ''}</p>`
    : `<form class="stack reply" method="post" action="/ticket/${esc(t.id)}/reply">${csrf(c)}<label>Reply<textarea name="body" rows="4" maxlength="${MAX.message}" required></textarea></label>
       <div><button class="btn sm" type="submit">Send reply</button> <span class="hint">Messages can’t be edited or deleted after sending.</span></div></form>`;
  return html(c, `Ticket ${t.id}`, `<p class="crumb"><a href="/my-appeals">My appeals</a></p>
  <div class="head"><h1>${esc(t.id)}</h1><span id="status">${statusPill(t.status)}</span></div>
  ${c.url.searchParams.get('new') ? '<div class="banner ok"><b>Your appeal is in.</b><p>A moderator will review it. We’ll message you on Discord when there’s an update, and replies will show up on this page.</p></div>' : ''}
  ${banner}
  <section class="panel"><h2>Original action</h2>${record ? recordCard(record, ctx.now()) : '<p class="dim">This record is no longer available.</p>'}</section>
  <section class="panel"><h2>Your appeal</h2><p class="dim">${esc(CATEGORIES[t.category].label)} appeal · sent ${esc(stamp(t.created_at))}</p><p class="prose">${esc(t.reason)}</p>
    ${t.context ? `<h3>Extra context</h3><p class="prose">${esc(t.context)}</p>` : ''}
    ${evidence.length ? `<h3>Evidence</h3><ul class="evidence">${evidence.map(e => e.kind === 'link'
      ? `<li><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(e.url)}</a></li>`
      : `<li><a href="/ticket/${esc(t.id)}/evidence/${esc(e.id)}" target="_blank" rel="noopener"><img src="/ticket/${esc(t.id)}/evidence/${esc(e.id)}" alt="Evidence image" loading="lazy" width="160"></a></li>`).join('')}</ul>` : ''}</section>
  <section><h2>Conversation</h2>
    <ol class="thread" id="thread" data-after="${lastId}" data-poll="/ticket/${esc(t.id)}/poll"${t.status === 'closed' ? ' data-closed="1"' : ''}>${messages.map(bubble).join('') || ''}</ol>
    ${messages.length ? '' : '<p class="dim" id="no-messages">No messages yet. Moderators will reply here.</p>'}
    <div id="composer">${composer}</div></section>`, { script: true });
}

async function reply(c, id) {
  const { ctx, who } = c;
  const t = await loadOwn(ctx, who, id);
  if (!t) return notFound(c);
  const body = text(c.form, 'body', 'Your reply', { max: MAX.message });
  if (t.status === 'closed') throw new UserError('This ticket is closed, so it can’t take new replies.');
  const burst = await ctx.db.one("SELECT COUNT(*) n FROM appeal_messages WHERE ticket_id=? AND author_type='user' AND created_at>?", [t.id, ctx.now() - 600]);
  if (Number(burst.n) >= 8) throw new UserError('You’re sending replies quickly. Wait a few minutes, then send the next one.');

  const now = ctx.now(), actor = { id: who.id, name: who.username };
  const staff = t.assigned_to
    ? [staffNotice(t.assigned_to, t, 'appeal.reply', `Reply on ${t.id}`, `${who.username} replied to their appeal.`, `m${now}`, now)]
    : await moderatorNotices(ctx, t, 'appeal.reply', `Reply on ${t.id}`, `${who.username} replied to their unclaimed appeal.`, `m${now}`, now);
  const applied = await change(ctx,
    ["UPDATE appeal_tickets SET status=CASE WHEN status='awaiting_user' THEN 'awaiting_staff' ELSE status END, updated_at=? WHERE id=? AND status!='closed'", [now, t.id]],
    [["INSERT INTO appeal_messages (ticket_id, author_type, author_id, author_name, body, created_at) VALUES (?,?,?,?,?,?)", [t.id, 'user', who.id, who.username, body, now]],
      audit(t.id, 'user', actor, 'message.user', { length: body.length }, now), ...staff]);
  if (!applied) throw new UserError('This ticket was just closed, so your reply wasn’t sent.');
  return go(`/ticket/${t.id}#composer`, ok('Reply sent.'));
}

async function poll(c, id) {
  const { ctx, who } = c;
  const t = await loadOwn(ctx, who, id);
  if (!t) return Response.json({ error: 'Not found' }, { status: 404, headers: HEADERS });
  const after = Math.max(0, Number.parseInt(c.url.searchParams.get('after'), 10) || 0);
  const rows = await ctx.db.all('SELECT id, author_type, body, created_at FROM appeal_messages WHERE ticket_id=? AND id>? ORDER BY id LIMIT 100', [t.id, after]);
  if (rows.length) await ctx.db.exec('UPDATE appeal_notifications SET read_at=? WHERE ticket_id=? AND user_discord_id=? AND read_at IS NULL', [ctx.now(), t.id, who.id]);
  return Response.json({ status: t.status, label: STATUS_LABEL[t.status], tone: TONE[t.status], closed: t.status === 'closed', messages: rows.map(m => ({ id: m.id, type: m.author_type, name: m.author_type === 'user' ? 'You' : 'DevLounge Moderation', body: m.body, at: stamp(m.created_at) })) }, { headers: HEADERS });
}

async function evidenceFile(c, id, eid) {
  const t = await loadOwn(c.ctx, c.who, id);
  if (!t || !/^[a-f0-9]{32}$/.test(eid)) return notFound(c);
  const item = await c.ctx.db.one("SELECT data, mime_type FROM appeal_evidence WHERE id=? AND ticket_id=? AND kind='image'", [eid, t.id]);
  if (!item) return notFound(c);
  return new Response(new Uint8Array(item.data), { headers: { ...HEADERS, 'content-security-policy': "default-src 'none'; sandbox", 'content-type': item.mime_type, 'content-disposition': 'inline', 'cross-origin-resource-policy': 'same-origin' } });
}

// --- Entry point -----------------------------------------------------------------------------------------
export async function handleAppeals(ctx, request, url) {
  const path = url.pathname.replace(/(.)\/$/, '$1');
  const get = request.method === 'GET' || request.method === 'HEAD';
  if (!get && request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: HEADERS });
  const wrap = res => (res.headers.get('content-type')?.startsWith('text/html') ? res : res);

  if (path === '/auth/discord' && get) return start(ctx, url);
  if (path === '/auth/callback' && get) return callback(ctx, request, url);

  const who = await authorize(ctx, request);
  const c = { ctx, request, url, who, flash: takeFlash(request), unread: 0, active: null, form: null };

  if (path === '/auth/logout' && request.method === 'POST') {
    if (!fromOwnSite(request, ctx.config.appealUrl)) return new Response('Forbidden', { status: 403, headers: HEADERS });
    const form = await request.formData().catch(() => null);
    if (who && form?.get('csrf') !== who.csrf) return new Response('Forbidden', { status: 403, headers: HEADERS });
    const token = cookies(request)[APPEAL_COOKIE];
    if (/^[a-f0-9]{64}$/.test(token ?? '')) await ctx.db.exec('DELETE FROM appeal_sessions WHERE token_hash=?', [await sha256(token)]);
    return redirect('/', [clear(APPEAL_COOKIE)]);
  }

  if (who) c.unread = Number((await ctx.db.one('SELECT COUNT(*) n FROM appeal_notifications WHERE user_discord_id=? AND read_at IS NULL', [who.id])).n);
  const needLogin = () => (get ? redirect(`/auth/discord?return=${encodeURIComponent(safeReturn(path))}`) : new Response('Sign in again.', { status: 401, headers: HEADERS }));
  let m;
  try {
    if (path === '/' && get) { c.active = 'home'; return wrap(await home(c)); }
    if (!who) {
      if (/^\/(appeal|my-appeals|ticket)(\/|$)/.test(path)) return needLogin();
      return notFound(c);
    }
    if (!get) {
      if (!fromOwnSite(request, ctx.config.appealUrl)) return new Response('Forbidden', { status: 403, headers: HEADERS });
      try { c.form = await request.formData(); } catch { return new Response('Bad request', { status: 400, headers: HEADERS }); }
      if (c.form.get('csrf') !== who.csrf) return new Response('Forbidden', { status: 403, headers: HEADERS });
    }
    if (get && path === '/my-appeals') { c.active = 'mine'; return await mine(c); }
    if (get && (m = path.match(/^\/appeal\/(warn|mute|ban)$/))) { c.active = 'home'; return await category(c, m[1]); }
    if ((m = path.match(/^\/appeal\/(warn|mute|ban)\/([a-f0-9]{32})$/))) { c.active = 'home'; return get ? await form(c, m[1], m[2]) : await submit(c, m[1], m[2]); }
    if (get && (m = path.match(/^\/ticket\/(AP-[A-Z0-9]{8})$/))) { c.active = 'mine'; return await ticketPage(c, m[1]); }
    if (get && (m = path.match(/^\/ticket\/(AP-[A-Z0-9]{8})\/poll$/))) return await poll(c, m[1]);
    if (get && (m = path.match(/^\/ticket\/(AP-[A-Z0-9]{8})\/evidence\/([a-f0-9]{32})$/))) return await evidenceFile(c, m[1], m[2]);
    if (!get && (m = path.match(/^\/ticket\/(AP-[A-Z0-9]{8})\/reply$/))) return await reply(c, m[1]);
    return notFound(c);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    const back = get ? path : new URL(request.headers.get('referer') ?? url, url).origin === url.origin ? new URL(request.headers.get('referer') ?? url).pathname : '/';
    return go(back, bad(e.message));
  }
}
