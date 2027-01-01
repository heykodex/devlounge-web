/** /tickets: pick what it's about, fill in the form, and chat with staff. Also the DevLounge bot's door in (/internal/tickets). */
import { cookie, cookies, currentSession, redirect } from './auth.mjs';
import { fromOwnSite, randomId, UserError } from './util.mjs';
import * as web from './web.mjs';
import { esc, stamp, mascot } from './web.mjs';
import { change } from './appeals-data.mjs';
import { signedApi } from './marketplace-api.mjs';
import { CATEGORIES, MEMBER_STATUS, TICKET, MESSAGE_MAX, IMAGE_MAX, category, audit, messageStmt, imageStmts, staffNotices, ticketStaff, readMessage, createTicket, thread, formImages, imageResponse } from './tickets-data.mjs';

const FLASH = '__Host-dl_tk', BASE = '/tickets';
const HEADERS = { ...web.SECURITY_HEADERS, 'content-security-policy': web.SECURITY_HEADERS['content-security-policy'].replace("form-action", "connect-src 'self'; form-action") };
const flashOf = request => { try { return String(JSON.parse(decodeURIComponent(cookies(request)[FLASH] ?? ''))).slice(0, 300); } catch { return ''; } };
const go = (location, error) => redirect(location, error ? [cookie(FLASH, encodeURIComponent(JSON.stringify(error)), 60)] : []);
const TONE = { open: 'blue', awaiting_user: 'warn', awaiting_staff: 'blue', closed: '' };
const pill = s => `<span class="mk-pill${TONE[s] ? ` is-${TONE[s]}` : ''}">${esc(MEMBER_STATUS[s])}</span>`;
const csrf = s => `<input type="hidden" name="csrf" value="${esc(s.csrf_token)}">`;
const me = s => ({ id: s.discord_id, name: s.username });
const filePicker = '<input type="file" name="images" accept="image/png,image/jpeg,image/webp,image/gif" multiple>';

async function show(c, title, body, { status = 200, script = false, error = '' } = {}) {
  const site = { ...c.ctx, shell: async () => (await c.ctx.shell())
    .replace('</head>', `<link rel="stylesheet" href="/marketplace.css"><link rel="stylesheet" href="/tickets.css">${script ? '<script src="/chat.js" defer></script>' : ''}\n</head>`)
    .replace('class="app-main wrap"', 'class="app-main wrap mk-main tk-main"') };
  const flash = error || flashOf(c.request);
  const res = await web.page(site, title, `<div class="mk">${flash ? `<p class="mk-flash is-err" role="alert">${esc(flash)}</p>` : ''}${body}</div>`, { status, session: c.session });
  res.headers.set('content-security-policy', HEADERS['content-security-policy']);
  if (flash) res.headers.append('set-cookie', cookie(FLASH, '', 0));
  return res;
}

// --- Start and list ----------------------------------------------------------------------------------------------
async function home(c) {
  const rows = c.session ? await c.ctx.db.all(
    `SELECT t.id, t.category, t.subject, t.status, t.updated_at, EXISTS (SELECT 1 FROM support_notifications n WHERE n.ticket_id=t.id AND n.read_at IS NULL) AS unread
     FROM support_tickets t WHERE t.user_discord_id=? ORDER BY t.status='closed', t.updated_at DESC, t.id LIMIT 50`, [c.session.discord_id]) : [];
  return show(c, 'Tickets', `
    <header class="mk-hero">${mascot('happy')}<h1>Tickets</h1><p>Talk to DevLounge staff in private. Pick what it’s about.</p></header>
    ${rows.length ? `<section class="tk-mine"><h2>Your tickets</h2><ul>${rows.map(t => `<li><a href="${BASE}/${t.id}"><span><b>${esc(t.subject)}</b><small>${esc(CATEGORIES[t.category].label)} · ${esc(stamp(t.updated_at))}</small></span><span class="mk-tags">${t.unread ? '<span class="mk-pill is-ok">New reply</span>' : ''}${pill(t.status)}</span></a></li>`).join('')}</ul></section><h2>Open a new ticket</h2>` : ''}
    <section class="mk-kinds">${Object.entries(CATEGORIES).map(([id, d]) => `<a href="${BASE}/new/${id}"><h2>${esc(d.label)}</h2><p>${esc(d.about)}</p></a>`).join('')}
      <a href="${esc(c.ctx.config.appealUrl)}"><h2>Appeal a punishment</h2><p>Warnings, mutes and bans have their own page.</p></a></section>
    ${c.session ? '' : `<p class="mk-fine">Already have a ticket? <a href="/signup?return=${BASE}">Sign in</a> to see it.</p>`}`);
}

function form(c, id, draft, error) {
  const d = category(id);
  const field = f => {
    const attrs = `name="${f.id}" minlength="${f.size[0]}" maxlength="${f.size[1]}" placeholder="${esc(f.hint)}"${f.optional ? '' : ' required'}`, value = esc(draft?.get(f.id) ?? '');
    return `<label><span>${esc(f.label)}${f.optional ? ' <i>Optional</i>' : ''}</span>${f.long ? `<textarea rows="4" ${attrs}>${value}</textarea>` : `<input type="text" ${attrs} value="${value}">`}</label>`;
  };
  return show(c, d.label, `
    <p class="tk-crumb"><a href="${BASE}">Tickets</a></p>
    <header class="mk-hero"><h1>${esc(d.label)}</h1><p>${esc(d.about)}</p></header>
    <form class="mk-form" method="post" action="${BASE}/new/${id}" enctype="multipart/form-data">${csrf(c.session)}
      ${d.fields.map(field).join('')}
      <label><span>Pictures <i>Optional, up to ${IMAGE_MAX}</i></span>${filePicker}</label>
      <p class="mk-fine">Never send a password, cookie or login code. Staff will never ask for one.</p>
      <p><button class="mk-btn" type="submit">Open ticket</button></p>
    </form>`, { error, status: error ? 400 : 200 });
}

// --- The chat ----------------------------------------------------------------------------------------------------
/** Someone else's ticket looks exactly like one that doesn't exist. */
const own = (c, id) => c.ctx.db.one('SELECT * FROM support_tickets WHERE id=? AND user_discord_id=?', [id, c.session.discord_id]);
const picture = id => pic => `<a href="${BASE}/${id}/image/${pic}" target="_blank" rel="noopener"><img src="${BASE}/${id}/image/${pic}" alt="Attached picture" loading="lazy"></a>`;
const nameOf = m => ({ user: 'You', staff: 'DevLounge Staff', system: 'DevLounge' })[m.author_type];
async function seen(c, t) {
  const now = c.ctx.now();
  if (t.user_seen_at > now - 20) { if (!(await c.ctx.db.one('SELECT 1 FROM support_notifications WHERE ticket_id=? AND read_at IS NULL', [t.id]))) return; }
  await c.ctx.db.batch([['UPDATE support_tickets SET user_seen_at=? WHERE id=?', [now, t.id]], ['UPDATE support_notifications SET read_at=? WHERE ticket_id=? AND read_at IS NULL', [now, t.id]]]);
}

async function chat(c, t) {
  const [messages, pics] = await Promise.all([thread(c.ctx, t.id), formImages(c.ctx, t.id)]);
  await seen(c, t);
  const img = picture(t.id), closed = t.status === 'closed';
  return show(c, t.subject, `
    <p class="tk-crumb"><a href="${BASE}">Tickets</a></p>
    <header class="tk-head"><div><h1>${esc(t.subject)}</h1><p>${esc(CATEGORIES[t.category].label)} · ${esc(t.id)}</p></div><span id="chat-status">${pill(t.status)}</span></header>
    <details class="tk-form"${messages.length ? '' : ' open'}><summary>What you sent</summary><dl>${JSON.parse(t.answers_json).map(([q, a]) => `<div><dt>${esc(q)}</dt><dd>${esc(a)}</dd></div>`).join('')}</dl>${pics.length ? `<p class="tk-pics">${pics.map(p => img(p.id)).join('')}</p>` : ''}</details>
    <ol class="tk-thread" data-chat data-poll="${BASE}/${t.id}/poll" data-image="${BASE}/${t.id}/image/" data-after="${messages.at(-1)?.id ?? 0}" aria-live="polite">${messages.map(m => `<li class="msg ${m.author_type}"><div class="who"><b>${nameOf(m)}</b><time>${esc(stamp(m.created_at))}</time></div>${m.body ? `<div class="body">${esc(m.body)}</div>` : ''}${m.pics.length ? `<p class="tk-pics">${m.pics.map(img).join('')}</p>` : ''}</li>`).join('')}</ol>
    ${messages.length ? '' : '<p class="mk-fine" data-chat-empty>Staff have your ticket. Their reply shows up here, and the DevLounge bot messages you on Discord if you’ve left the page.</p>'}
    ${closed ? '' : `<form class="tk-reply" data-chat-form method="post" action="${BASE}/${t.id}/reply" enctype="multipart/form-data">${csrf(c.session)}
      <label><span class="sr">Your message</span><textarea name="body" rows="3" maxlength="${MESSAGE_MAX}" placeholder="Write a message"></textarea></label>
      <div><label class="tk-file"><span class="sr">Add pictures</span>${filePicker}</label><button class="mk-btn" type="submit">Send</button></div></form>
    <details class="tk-close" data-chat-close><summary>Close this ticket</summary><form method="post" action="${BASE}/${t.id}/close">${csrf(c.session)}<p>Close it if you don’t need help any more. You won’t be able to reply after.</p><button class="mk-btn is-quiet" type="submit">Close ticket</button></form></details>`}
    <p class="mk-fine" data-chat-closed${closed ? '' : ' hidden'}>This ticket is closed. <a href="${BASE}">Open a new one</a> if you still need help.</p>`, { script: true });
}

async function poll(c, t) {
  const after = Math.max(0, parseInt(c.url.searchParams.get('after'), 10) || 0), messages = await thread(c.ctx, t.id, after);
  await seen(c, t);
  return Response.json({ label: MEMBER_STATUS[t.status], pill: `mk-pill${TONE[t.status] ? ` is-${TONE[t.status]}` : ''}`, closed: t.status === 'closed',
    messages: messages.map(m => ({ id: m.id, type: m.author_type, name: nameOf(m), body: m.body, at: stamp(m.created_at), pics: m.pics })) }, { headers: HEADERS });
}

const GONE = 'This ticket is closed, so your message wasn’t sent.';
async function reply(c, t) {
  if (t.status === 'closed') throw new UserError(GONE);
  const { body, pics } = await readMessage(c.form), now = c.ctx.now(), ref = randomId(), user = me(c.session);
  const burst = await c.ctx.db.one("SELECT COUNT(*) n FROM support_messages WHERE ticket_id=? AND author_type='user' AND created_at>?", [t.id, now - 300]);
  if (Number(burst.n) >= 15) throw new UserError('You’re sending messages quickly. Wait a few minutes.');
  const people = t.assigned_to ? [{ user_id: t.assigned_to }] : (await ticketStaff(c.ctx, t.category)).filter(p => p.user_id !== user.id);
  if (!(await change(c.ctx, ["UPDATE support_tickets SET status=CASE WHEN status='open' THEN 'open' ELSE 'awaiting_staff' END, updated_at=? WHERE id=? AND status!='closed'", [now, t.id]],
    [messageStmt(t.id, ref, 'user', user, body, now), ...imageStmts(t.id, ref, pics, now), ...staffNotices(t, people, 'New message on a ticket', `${user.name}: ${CATEGORIES[t.category].label}.`, now)]))) throw new UserError(GONE);
  return go(`${BASE}/${t.id}`);
}
async function close(c, t) {
  const now = c.ctx.now(), user = me(c.session);
  await change(c.ctx, ["UPDATE support_tickets SET status='closed', closed_by_name=?, closed_at=?, updated_at=? WHERE id=? AND status!='closed'", [user.name, now, now, t.id]],
    [messageStmt(t.id, randomId(), 'system', null, `${user.name} closed this ticket.`, now), audit(t.id, user, 'ticket.closed', null, now)]);
  return go(`${BASE}/${t.id}`);
}

export async function handleTickets(ctx, request, url, path) {
  const get = request.method === 'GET' || request.method === 'HEAD', c = { ctx, request, url, session: await currentSession(ctx, request) };
  if (!get && request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (path === BASE && get) return home(c);
  const wanted = category(path.match(/^\/tickets\/new\/([a-z]+)$/)?.[1]) && path.split('/')[3];
  const m = path.match(new RegExp(`^/tickets/${TICKET}(?:/(poll|reply|close|image/([a-f0-9]{32})))?$`));
  if (!wanted && !m) return web.notFound(ctx);
  if (!c.session) return get && !m?.[2] ? redirect(`/signup?return=${encodeURIComponent(path)}`) : new Response('Sign in again.', { status: 401, headers: HEADERS });

  const json = request.headers.get('x-chat') === '1'; // chat.js sends without leaving the page
  if (!get) {
    if (!fromOwnSite(request, ctx.config.siteUrl)) return new Response('Forbidden', { status: 403, headers: HEADERS });
    try { c.form = await request.formData(); } catch { return new Response('Bad request', { status: 400, headers: HEADERS }); }
    if (c.form.get('csrf') !== c.session.csrf_token) return new Response('Forbidden', { status: 403, headers: HEADERS });
  }
  if (wanted) {
    if (get) return form(c, wanted);
    try { return redirect(`${BASE}/${await createTicket(ctx, me(c.session), wanted, c.form, 'website')}`); }
    catch (e) { if (e instanceof UserError) return form(c, wanted, c.form, e.message); throw e; }
  }
  const t = await own(c, m[1]);
  if (!t) return web.notFound(ctx);
  if (get) {
    if (!m[2]) return chat(c, t);
    if (m[2] === 'poll') return poll(c, t);
    return (m[3] && await imageResponse(ctx, t.id, m[3], HEADERS)) || web.notFound(ctx);
  }
  if (m[2] !== 'reply' && m[2] !== 'close') return new Response('Method not allowed', { status: 405 });
  try {
    const res = await (m[2] === 'reply' ? reply : close)(c, t);
    return json ? Response.json({ ok: true }, { headers: HEADERS }) : res;
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return json ? Response.json({ error: e.message }, { status: 400, headers: HEADERS }) : go(`${BASE}/${t.id}`, e.message);
  }
}

/** The DevLounge bot opens tickets here from its form in Discord. Who is asking comes from the signed body. */
export const handleTicketApi = (ctx, request) => signedApi(ctx, request, async body => {
  if (body.action !== 'create') throw new UserError('Unknown action.');
  const id = String(body.userId ?? '');
  if (!/^\d{5,25}$/.test(id)) throw new UserError('Missing user.');
  const answers = new FormData();
  for (const [k, v] of Object.entries(body.answers ?? {})) answers.set(k, String(v));
  const ticket = await createTicket(ctx, { id, name: String(body.username ?? id).slice(0, 80) }, body.category, answers, 'discord');
  return { id: ticket, url: `${ctx.config.siteUrl}${BASE}/${ticket}` };
});
