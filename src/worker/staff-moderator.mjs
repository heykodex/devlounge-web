/** Moderator: Commands (run by LoungeBot), Modlogs, the staff view of a modlog, and Appeals. */
import { esc } from './web.mjs';
import { statusOf } from './web.mjs';
import { formatDuration } from './duration.mjs';
import { RECORD_ID, parseModlogId, hex } from './util.mjs';
import { canView, moderationRank } from './staff-permissions.mjs';
import { auditStmt } from './staff-data.mjs';
import { view, done, missing, text, UserError, PAGE_HEADERS } from './staff-kit.mjs';
import { empty, pill, when, day, csrfField, notice } from './staff-ui.mjs';

const NOUN = { warn: 'Warning', mute: 'Mute', ban: 'Ban' };
const RANK = { 1: 'Moderator', 2: 'Senior Moderator', 3: 'Head Moderator', 4: 'Management' };
const STATUS = { pending: ['Pending', ''], active: ['Active', 'warn'], expired: ['Expired', ''], revoked: ['Lifted', 'ok'], failed: ['Failed', 'bad'] };
const PER_PAGE = 20;

export const durationText = r => (r.action === 'warn' ? 'Not applicable' : r.action === 'ban' && r.duration_seconds == null ? 'Permanent' : formatDuration(r.duration_seconds, r.action));
const statusPill = (r, now) => { const s = statusOf(r, now), [label, tone] = STATUS[s] ?? [s, '']; return pill(label, tone); };

// --- Talking to LoungeBot ----------------------------------------------------------------------------------
const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const hmac = async (secret, data) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
};
export const botConfigured = ctx => !!(ctx.config.botApiUrl && ctx.config.staffApiSecret);

/** Runs a moderation action through LoungeBot, so the dashboard and the slash commands share one set of rules. */
async function bot(c, payload) {
  const { ctx } = c, rank = moderationRank(c.p);
  if (!rank) throw new UserError('Your role can view moderation but not issue it.');
  if (!botConfigured(ctx)) throw new UserError('The dashboard isn’t connected to LoungeBot yet. An administrator needs to set BOT_API_URL and STAFF_API_SECRET.');
  const body = JSON.stringify({ ...payload, actor: { id: c.p.id, username: c.p.name, rank } }), ts = String(ctx.now());
  let res;
  try {
    res = await ctx.fetch(new URL('/internal/staff-action', ctx.config.botApiUrl).href, {
      method: 'POST', body,
      headers: { 'content-type': 'application/json', 'x-staff-timestamp': ts, 'x-staff-signature': await hmac(ctx.config.staffApiSecret, `${ts}.${body}`) },
    });
  } catch (e) { console.error('bot unreachable', e.message); throw new UserError('LoungeBot couldn’t be reached. Nothing was changed. Try again in a moment.'); }
  const out = await res.json().catch(() => null);
  if (res.status === 422 && out?.error) throw new UserError(out.error);
  if (!res.ok || !out?.ok) { console.error('bot refused', res.status, out?.error); throw new UserError('LoungeBot didn’t accept that request. Nothing was changed.'); }
  return out;
}

async function evidenceFrom(form) {
  const links = String(form.get('evidence_links') ?? '').split('\n').map(s => s.trim()).filter(Boolean);
  if (links.length > 5) throw new UserError('Add up to 5 evidence links.');
  const files = form.getAll('images').filter(f => typeof f !== 'string' && f.size > 0);
  if (files.length > 4) throw new UserError('Add up to 4 images.');
  let total = 0;
  const images = [];
  for (const f of files) {
    if (f.size > 4 * 1024 * 1024) throw new UserError(`${f.name || 'An image'} is over 4 MB.`);
    if ((total += f.size) > 9 * 1024 * 1024) throw new UserError('Images can add up to 9 MB in total.');
    images.push({ filename: String(f.name || 'evidence').slice(0, 100), data: b64(new Uint8Array(await f.arrayBuffer())) });
  }
  return { evidenceLinks: links, images };
}

const DISCORD_ID = /^\d{5,25}$/;
const userId = (form, key = 'user') => { const v = String(form.get(key) ?? '').trim(); if (!DISCORD_ID.test(v)) throw new UserError('Enter a Discord user ID (numbers only).'); return v; };
const modlogId = (form, key = 'modlog') => parseModlogId(form.get(key) ?? '');
async function issueAction(c, kind) {
  const f = c.form, reason = text(f, 'reason', 'Reason', { max: 1000 });
  const duration = kind === 'warn' ? undefined : kind === 'ban' ? (String(f.get('duration') ?? '').trim() || 'perm') : text(f, 'duration', 'Duration', { max: 20 });
  const out = await bot(c, { kind, userId: userId(f), reason, duration, ...(await evidenceFrom(f)) });
  await c.ctx.db.batch([auditStmt(c.p, `mod.${kind}`, 'modlog', out.modlogId, null, { via: 'dashboard', target: f.get('user') }, c.ctx.now())]);
  return done(`/modlogs/${out.modlogId}`, `${NOUN[kind]} issued.${out.dm === false ? ' The member couldn’t be messaged.' : ''}`);
}

async function noteAction(c) {
  const f = c.form, target = String(f.get('target') ?? '').trim(), body = text(f, 'text', 'Note', { max: 2000 });
  const isRecord = !DISCORD_ID.test(target);
  const id = isRecord ? parseModlogId(target) : null;
  await bot(c, { kind: 'note', userId: isRecord ? undefined : target, modlogId: id ?? undefined, text: body });
  await c.ctx.db.batch([auditStmt(c.p, 'mod.note', id ? 'modlog' : 'user', id ?? target, null, { via: 'dashboard' }, c.ctx.now())]);
  const back = String(f.get('return') ?? '');
  return done(RECORD_ID.test(back.replace('/modlogs/', '')) && back.startsWith('/modlogs/') ? back : id ? `/modlogs/${id}` : `/mod/modlogs?user=${target}`, 'Note added.');
}

async function editAction(c) {
  const f = c.form, id = modlogId(f);
  const record = await c.ctx.db.one('SELECT action FROM moderation_records WHERE id=?', [id]);
  if (!record) throw new UserError('No modlog found with that ID.');
  const remove = String(f.get('remove_evidence') ?? '').trim();
  if (remove && !/^\d{1,2}$/.test(remove)) throw new UserError('Evidence numbers look like 1, 2, 3…');
  const out = await bot(c, {
    kind: 'edit', action: record.action, modlogId: id, reason: String(f.get('reason') ?? '').trim() || undefined,
    duration: String(f.get('duration') ?? '').trim() || undefined, revoke: f.get('revoke') === 'on', removeEvidence: remove || undefined,
    note: String(f.get('note') ?? '').trim() || undefined, editReason: String(f.get('edit_reason') ?? '').trim() || undefined, ...(await evidenceFrom(f)),
  });
  await c.ctx.db.batch([auditStmt(c.p, 'mod.edit', 'modlog', id, null, { via: 'dashboard' }, c.ctx.now())]);
  return done(`/modlogs/${out.modlogId}`, 'Modlog updated.');
}

async function editNoteAction(c) {
  const f = c.form, noteId = String(f.get('note_id') ?? '').trim().toLowerCase();
  if (!RECORD_ID.test(noteId)) throw new UserError('That isn’t a note ID.');
  await bot(c, { kind: 'edit-note', noteId, text: text(f, 'text', 'Note', { max: 2000 }), editReason: String(f.get('edit_reason') ?? '').trim() || undefined });
  await c.ctx.db.batch([auditStmt(c.p, 'mod.edit-note', 'note', noteId, null, { via: 'dashboard' }, c.ctx.now())]);
  return done('/mod/commands?tab=edit-note', 'Note updated.');
}

// --- Commands page -------------------------------------------------------------------------------------------
const TABS = [['warn', 'Warn'], ['mute', 'Mute'], ['ban', 'Ban'], ['note', 'Note'], ['edit', 'Edit record'], ['edit-note', 'Edit note'], ['timeline', 'Timeline']];
const evidenceInputs = (required = true) => `<label>Evidence links <small>One per line, up to 5${required ? '. Evidence is required: add a link or an image' : ''}</small><textarea name="evidence_links" placeholder="https://…"></textarea></label>
  <label>Evidence images <small>Up to 4 images, 4 MB each</small><input type="file" name="images" accept="image/png,image/jpeg,image/gif,image/webp" multiple></label>`;
const submit = (label, danger) => `<div><button class="btn sm${danger ? ' danger' : ''}" type="submit">${label}</button></div>`;

function formFor(c, tab) {
  const open = (action, extra = '') => `<form class="stack panel" method="post" action="/mod/commands/${action}" enctype="multipart/form-data"${extra}>${csrfField(c)}`;
  const who = '<label>Member’s Discord user ID<input type="text" name="user" inputmode="numeric" pattern="[0-9]{5,25}" required></label>';
  const reason = '<label>Reason <small>Shown to the member</small><textarea name="reason" maxlength="1000" required></textarea></label>';
  switch (tab) {
    case 'warn': return `${open('warn')}${who}${reason}${evidenceInputs()}${submit('Issue warning')}</form>`;
    case 'mute': return `${open('mute')}${who}<label>Duration <small>For example 30m, 2h, 3d. Up to 28 days</small><input type="text" name="duration" required></label>${reason}${evidenceInputs()}${submit('Issue mute')}</form>`;
    case 'ban': return `${open('ban')}${who}<label>Duration <small>Leave empty for a permanent ban</small><input type="text" name="duration"></label>${reason}${evidenceInputs()}${submit('Issue ban', true)}</form>`;
    case 'note': return `${open('note')}<label>Member’s Discord user ID, or modlog ID<input type="text" name="target" required></label><label>Note <small>Staff only. The member never sees it</small><textarea name="text" maxlength="2000" required></textarea></label>${submit('Add note')}</form>`;
    case 'edit': return `${open('edit')}<label>Modlog ID or link<input type="text" name="modlog" required></label>
      <label>New reason <small>Leave empty to keep it</small><textarea name="reason" maxlength="1000"></textarea></label>
      <label>New duration <small>Leave empty to keep it</small><input type="text" name="duration"></label>
      <label><span><input type="checkbox" name="revoke"> Lift this mute or ban now</span></label>
      <label>Remove evidence number <small>Optional. It stays on file, hidden from the public</small><input type="text" name="remove_evidence" inputmode="numeric"></label>
      ${evidenceInputs(false)}<label>Internal note <small>Optional</small><textarea name="note" maxlength="2000"></textarea></label>
      <label>Why are you editing this? <small>Optional. Kept in the history</small><input type="text" name="edit_reason" maxlength="500"></label>${submit('Save changes')}</form>`;
    case 'edit-note': return `${open('edit-note')}<label>Note ID<input type="text" name="note_id" required></label><label>New text<textarea name="text" maxlength="2000" required></textarea></label>
      <label>Why are you editing this? <small>Optional</small><input type="text" name="edit_reason" maxlength="500"></label>${submit('Save note')}</form>`;
    default: return `<form class="stack panel" method="get" action="/mod/timeline"><label>Modlog ID or link<input type="text" name="id" required></label>${submit('Show timeline')}</form>`;
  }
}

async function commands(c) {
  const tab = TABS.find(([k]) => k === c.url.searchParams.get('tab'))?.[0] ?? 'warn';
  const can = moderationRank(c.p), connected = botConfigured(c.ctx);
  const body = `<h2>Commands</h2><p class="sub">The same actions as the Discord slash commands, run by LoungeBot with the same rules and the same records.</p>
  ${!can ? notice('Your role can view moderation but can’t issue it, so the forms are turned off.') : !connected ? notice('The dashboard isn’t connected to LoungeBot yet. Set <code>BOT_API_URL</code> and <code>STAFF_API_SECRET</code> on the website Worker, and <code>STAFF_API_SECRET</code> on LoungeBot. Until then these forms can’t run.') : ''}
  <nav class="tabs" aria-label="Commands">${TABS.map(([k, l]) => `<a href="/mod/commands?tab=${k}"${k === tab ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
  ${can || tab === 'timeline' ? formFor(c, tab) : ''}`;
  return view('Commands', 'commands', body);
}

const timelineRedirect = async c => { const id = parseModlogId(c.url.searchParams.get('id') ?? ''); return done(`/modlogs/${id}#timeline`, ''); };

// --- Modlogs ------------------------------------------------------------------------------------------------
const like = s => `%${s.replace(/[\\%_]/g, m => `\\${m}`)}%`;

async function modlogs(c) {
  const { ctx, url } = c, now = ctx.now();
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100), user = url.searchParams.get('user') ?? '';
  const page = Math.max(1, Math.min(500, Number(url.searchParams.get('page')) || 1));
  const where = [], args = [];
  if (DISCORD_ID.test(user)) { where.push('target_discord_id=?'); args.push(user); }
  if (q) {
    let id = null; try { id = parseModlogId(q); } catch {}
    if (id) { where.push('id=?'); args.push(id); }
    else if (DISCORD_ID.test(q)) { where.push('(target_discord_id=? OR moderator_discord_id=?)'); args.push(q, q); }
    else { where.push("(target_username LIKE ? ESCAPE '\\' OR moderator_username LIKE ? ESCAPE '\\')"); args.push(like(q), like(q)); }
  }
  const rows = await ctx.db.all(`SELECT id, action, status, expires_at, reason, issued_at, target_discord_id, target_username, moderator_username FROM moderation_records
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY issued_at DESC, id DESC LIMIT ? OFFSET ?`, [...args, PER_PAGE + 1, (page - 1) * PER_PAGE]);
  const more = rows.length > PER_PAGE, shown = rows.slice(0, PER_PAGE);
  const history = DISCORD_ID.test(user) ? shown[0]?.target_username ?? user : null;
  const qs = (n) => `?${new URLSearchParams({ ...(q && { q }), ...(DISCORD_ID.test(user) && { user }), page: n })}`;
  const body = `<h2>${history ? `History for ${esc(history)}` : 'Modlogs'}</h2><p class="sub">${history ? `Every record for user ID ${esc(user)}, newest first. <a href="/mod/modlogs">Back to all modlogs</a>` : 'Recent warnings, mutes and bans. Search by username, Discord user ID or modlog ID.'}</p>
  <form class="bar-actions" method="get" action="/mod/modlogs"><input type="search" name="q" value="${esc(q)}" placeholder="Username, user ID or modlog ID" aria-label="Search modlogs" maxlength="100">${DISCORD_ID.test(user) ? `<input type="hidden" name="user" value="${esc(user)}">` : ''}<button class="btn sm" type="submit">Search</button></form>
  ${shown.length ? `<div class="panel flush scroll"><table><thead><tr><th>Member</th><th>Action</th><th>Reason</th><th>Issued by</th><th>Date</th><th>Modlog</th></tr></thead><tbody>${shown.map(r => `<tr>
    <td><a href="/mod/modlogs?user=${esc(r.target_discord_id)}">${esc(r.target_username)}</a><br><span class="hint">${esc(r.target_discord_id)}</span></td>
    <td>${esc(NOUN[r.action])}<br>${statusPill(r, now)}</td><td>${esc(r.reason.length > 70 ? `${r.reason.slice(0, 70)}…` : r.reason)}</td>
    <td>${esc(r.moderator_username)}</td><td>${day(r.issued_at)}</td><td><a href="/modlogs/${r.id}"><code>${r.id.slice(0, 8)}…</code></a></td></tr>`).join('')}</tbody></table></div>
    <div class="bar-actions">${page > 1 ? `<a class="ghost sm" href="${qs(page - 1)}">Newer</a>` : ''}${more ? `<a class="ghost sm" href="${qs(page + 1)}">Older</a>` : ''}</div>`
    : empty('inbox', q || history ? 'No modlogs match' : 'No modlogs yet', q || history ? 'Try a different username, user ID or modlog ID.' : 'Records appear here as soon as someone is warned, muted or banned.')}`;
  return view('Modlogs', 'modlogs', body);
}

const changeText = ch => Object.entries(ch).map(([k, v]) => `${esc(k.replace(/_/g, ' '))}: <b>${esc(v.from ?? '—')}</b> → <b>${esc(v.to ?? '—')}</b>`).join('<br>');

async function modlog(c) {
  const { ctx } = c, id = String(c.params.id).toLowerCase();
  if (!RECORD_ID.test(id)) return missing();
  const r = await ctx.db.one('SELECT * FROM moderation_records WHERE id=?', [id]);
  if (!r) return missing();
  const now = ctx.now();
  const [evidence, notes, edits, dms, audits] = await Promise.all([
    ctx.db.all('SELECT id, kind, url, filename, mime_type, size_bytes, uploaded_by, created_at, removed_at, removed_by FROM moderation_evidence WHERE record_id=? ORDER BY created_at, rowid', [id]),
    ctx.db.all('SELECT * FROM moderation_notes WHERE record_id=? OR target_discord_id=? ORDER BY created_at DESC LIMIT 50', [id, r.target_discord_id]),
    ctx.db.all('SELECT * FROM moderation_edits WHERE record_id=? ORDER BY created_at, rowid', [id]),
    ctx.db.all('SELECT kind, status, created_at FROM notification_logs WHERE record_id=? ORDER BY created_at', [id]),
    ctx.db.all("SELECT * FROM staff_audit_logs WHERE target_type='modlog' AND target_id=? ORDER BY id", [id]),
  ]);
  const parsed = edits.map(e => ({ ...e, ch: JSON.parse(e.changes) }));
  const reasonChanges = parsed.filter(e => e.ch.reason);
  const original = reasonChanges.length ? reasonChanges[0].ch.reason.from : r.reason;
  let n = 0;
  const numbered = evidence.map(e => ({ ...e, n: ++n }));

  const events = [
    { at: r.issued_at, t: `${NOUN[r.action]} issued by <b>${esc(r.moderator_username)}</b> (${RANK[r.moderator_rank] ?? 'Staff'})`, d: esc(original) },
    ...numbered.map(e => ({ at: e.created_at, t: `Evidence #${e.n} added (${e.kind === 'image' ? esc(e.filename) : 'link'}) by <code>${esc(e.uploaded_by)}</code>` })),
    ...numbered.filter(e => e.removed_at).map(e => ({ at: e.removed_at, t: `Evidence #${e.n} removed by <code>${esc(e.removed_by)}</code>. It stays on file, hidden from the public` })),
    ...parsed.map(e => ({ at: e.created_at, t: `Edited by <b>${esc(e.editor_username)}</b>`, d: `${changeText(e.ch)}${e.edit_reason ? `<br>Reason for the edit: ${esc(e.edit_reason)}` : ''}` })),
    ...notes.filter(x => x.record_id === id).map(x => ({ at: x.created_at, t: `Internal note by <b>${esc(x.author_username)}</b>`, d: esc(x.body) })),
    ...dms.map(x => ({ at: x.created_at, t: x.status === 'sent' ? `Member notified by direct message (${esc(x.kind)})` : `Direct message to the member failed (${esc(x.kind)})` })),
    ...audits.map(a => ({ at: a.at, t: `${esc(a.action)} from the dashboard by <b>${esc(a.actor_name)}</b>` })),
    ...(statusOf(r, now) === 'expired' && r.expires_at ? [{ at: r.expires_at, t: 'Expired automatically' }] : []),
  ].sort((a, b) => a.at - b.at);

  const rows = [
    ['Modlog ID', `<code>${id}</code>`], ['Public page', `<a href="${esc(ctx.config.siteUrl)}/modlogs/${id}">${esc(ctx.config.siteUrl)}/modlogs/${id}</a>`],
    ['Action', NOUN[r.action]], ['Status', statusPill(r, now)],
    ['Member', `<a href="/mod/modlogs?user=${esc(r.target_discord_id)}">${esc(r.target_username)}</a> <span class="hint">${esc(r.target_discord_id)}</span>`],
    ['Issued by', `${esc(r.moderator_username)} <span class="hint">${esc(r.moderator_discord_id)} · ${RANK[r.moderator_rank] ?? 'Staff'}</span>`],
    ['Reason', esc(r.reason)], ...(reasonChanges.length ? [['Original reason', esc(original)]] : []),
    ['Duration', esc(durationText(r))], ['Issued', when(r.issued_at)], ...(r.expires_at ? [[r.expires_at <= now ? 'Expired' : 'Expires', when(r.expires_at)]] : []),
    ['Last edited', r.edited_at ? when(r.edited_at) : 'Never'],
  ];
  const mayNote = !!moderationRank(c.p);
  const body = `<p class="hint"><a href="/mod/modlogs">← Modlogs</a></p><h2>${NOUN[r.action]} · ${esc(r.target_username)}</h2>
  <p class="sub">This is the same record as the public modlog page, plus everything only staff can see.</p>
  <div class="panel"><dl class="facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div>
  <h3 class="sub-h">Evidence</h3>
  ${numbered.length ? `<div class="grid g2">${numbered.map(e => `<div class="panel"><p class="hint">#${e.n}${e.removed_at ? ' · removed (staff only)' : ''} · ${when(e.created_at)}</p>${e.kind === 'image'
    ? `<a href="/modlogs/${id}/evidence/${e.id}"><img src="/modlogs/${id}/evidence/${e.id}" alt="Evidence #${e.n}: ${esc(e.filename)}" loading="lazy" width="100%"></a><p class="hint">${esc(e.filename)} · ${Math.ceil(e.size_bytes / 1024)} KB</p>`
    : `<a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(e.url)}</a>`}</div>`).join('')}</div>` : '<p class="hint">No evidence on this record.</p>'}
  <h3 class="sub-h" id="timeline">Timeline</h3>
  <ol class="timeline">${events.map(e => `<li><span class="when">${when(e.at)}</span><br>${e.t}${e.d ? `<br><span class="hint">${e.d}</span>` : ''}</li>`).join('')}</ol>
  <h3 class="sub-h">Internal notes</h3>
  ${notes.length ? `<div class="panel flush"><ul class="list">${notes.map(x => `<li class="row"><span><span class="t">${esc(x.body)}</span><br><span class="m">${esc(x.author_username)} · ${when(x.created_at)} · ${x.record_id ? 'this record' : 'this member'} · note <code>${esc(x.id)}</code></span></span></li>`).join('')}</ul></div>` : '<p class="hint">No notes yet.</p>'}
  ${mayNote ? `<form class="stack panel" method="post" action="/mod/commands/note">${csrfField(c)}<input type="hidden" name="target" value="${id}"><input type="hidden" name="return" value="/modlogs/${id}">
    <label>Add an internal note<textarea name="text" maxlength="2000" required></textarea></label><div><button class="btn sm" type="submit">Add note</button></div></form>` : ''}`;
  return view(`Modlog ${id.slice(0, 8)}`, 'modlogs', body);
}

async function evidenceFile(c) {
  const { ctx } = c, id = String(c.params.id).toLowerCase(), eid = String(c.params.eid).toLowerCase();
  if (!RECORD_ID.test(id) || !RECORD_ID.test(eid)) return missing();
  const item = await ctx.db.one("SELECT data, mime_type, filename FROM moderation_evidence WHERE id=? AND record_id=? AND kind='image'", [eid, id]);
  if (!item) return missing();
  return new Response(new Uint8Array(item.data), { headers: { ...PAGE_HEADERS, 'content-security-policy': "default-src 'none'; sandbox", 'content-type': item.mime_type, 'content-disposition': `inline; filename="${item.filename.replace(/[^\w .-]/g, '_')}"`, 'cross-origin-resource-policy': 'same-origin' } });
}

// --- Appeals ------------------------------------------------------------------------------------------------
async function appeals(c) {
  const types = [['ban', 'Ban appeals'], ['mute', 'Mute appeals'], ['warn', 'Warning appeals']];
  const type = types.find(([k]) => k === c.url.searchParams.get('type'))?.[0] ?? 'ban';
  const body = `<h2>Appeals</h2><p class="sub">Appeals from members, sorted by what they’re appealing.</p>
  <nav class="tabs" aria-label="Appeal type">${types.map(([k, l]) => `<a href="/mod/appeals?type=${k}"${k === type ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
  <div class="empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17h18M5 17V9m14 8V9M5 9c3 5 11 5 14 0"/></svg><h3>Hmm... seems like you encountered a broken bridge.</h3>
  <p>If you’re this, this means you probably clicked on something that isn’t built yet. This page might be coming soon!</p></div>`;
  return view('Appeals', 'appeals', body);
}

const canMod = p => canView(p, 'moderator');
const canIssue = p => !!moderationRank(p);
export const routes = [
  ['GET', '/mod/commands', { can: canMod }, commands],
  ['GET', '/mod/timeline', { can: canMod }, timelineRedirect],
  ...['warn', 'mute', 'ban'].map(k => ['POST', `/mod/commands/${k}`, { can: canIssue }, c => issueAction(c, k)]),
  ['POST', '/mod/commands/note', { can: canIssue }, noteAction],
  ['POST', '/mod/commands/edit', { can: canIssue }, editAction],
  ['POST', '/mod/commands/edit-note', { can: canIssue }, editNoteAction],
  ['GET', '/mod/modlogs', { can: canMod }, modlogs],
  ['GET', '/modlogs/:id', { can: canMod }, modlog],
  ['GET', '/modlogs/:id/evidence/:eid', { can: canMod }, evidenceFile],
  ['GET', '/mod/appeals', { can: canMod }, appeals],
];
