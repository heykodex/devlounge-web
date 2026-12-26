/** Marketplace Staff: check new portfolio projects, and handle reports. The same people who review listings. */
import { esc } from './web.mjs';
import { UserError } from './util.mjs';
import { view, done, missing, forbidden, PAGE_HEADERS } from './staff-kit.mjs';
import { empty, when, csrfField, confirm } from './staff-ui.mjs';
import { LIMITS, marketAccess, audit, userNotice, deliverDms } from './marketplace-data.mjs';

const HERE = '/market/portfolios';
const access = c => marketAccess(c.p, c.ctx.market);
const who = p => ({ id: p.id, name: p.name });
const reasonOf = form => {
  const v = String(form.get('reason') ?? '').trim();
  if (v.length < LIMITS.reason[0] || v.length > 300) throw new UserError('Write a reason of 5 to 300 characters.');
  return v;
};
const why = '<label>Reason, shown to the member<textarea name="reason" required minlength="5" maxlength="300"></textarea></label>';
const page = c => `${c.ctx.config.siteUrl}/portfolios/`;

async function queue(c) {
  const a = access(c), { ctx } = c;
  if (!a.listings) return forbidden();
  const [rows, reports, hidden] = await Promise.all([
    ctx.db.all("SELECT x.id, x.title, x.about, x.url, x.created_at, p.id pid, p.user_username, p.headline, p.about bio FROM portfolio_projects x JOIN portfolios p ON p.id=x.portfolio_id WHERE x.status='queued' ORDER BY x.created_at, x.id LIMIT 20"),
    a.history ? ctx.db.all("SELECT r.id, r.reason, r.created_at, p.id pid, p.user_username FROM portfolio_reports r JOIN portfolios p ON p.id=r.portfolio_id WHERE r.status='open' ORDER BY r.created_at LIMIT 50") : [],
    a.remove ? ctx.db.all('SELECT id, user_username, hidden_reason, hidden_by_name, hidden_at FROM portfolios WHERE hidden_at IS NOT NULL ORDER BY hidden_at DESC LIMIT 50') : [],
  ]);
  const hide = (id, key) => (a.remove ? confirm(c, { id: `hide-${key}`, open: 'Hide portfolio', title: 'Hide this portfolio?', text: 'Nobody else can see it until staff show it again.', action: `${HERE}/${id}/hide`, confirmLabel: 'Hide it', fields: why, danger: true, button: 'btn sm danger' }) : '');
  return view('Portfolios', 'm-portfolios', `<h2>Portfolio projects</h2><p class="sub">Oldest first. Nobody else sees a project until it’s approved. Reject stolen work, anything sexual or hateful, and links that aren’t safe.</p>
    ${rows.length ? rows.map(r => `<div class="panel"><h3>${esc(r.title)}</h3><p class="hint">${esc(r.user_username)} · ${esc(r.pid)} · ${when(r.created_at)}</p>
      <div class="thumbs"><a href="/market/portfolio-image/${r.id}"><img src="/market/portfolio-image/${r.id}" alt="" width="180" height="110" loading="lazy"></a></div>
      ${r.about ? `<p>${esc(r.about)}</p>` : ''}${r.url ? `<p><a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(r.url)}</a></p>` : ''}
      <p class="hint">Their page says: ${esc(r.headline)}. ${esc(r.bio.length > 300 ? `${r.bio.slice(0, 299)}…` : r.bio)}</p>
      <div class="actions"><form method="post" action="${HERE}/projects/${r.id}/approve" class="inline">${csrfField(c)}<button class="btn sm">Approve</button></form>
      ${confirm(c, { id: `no-${r.id}`, open: 'Reject', title: 'Reject this project?', text: 'The member sees your reason.', action: `${HERE}/projects/${r.id}/reject`, confirmLabel: 'Reject', fields: why, danger: true, button: 'btn sm danger' })}${hide(r.pid, r.id)}</div></div>`).join('') : empty('check', 'Nothing to check', 'New projects show up here.')}
    ${a.history ? `<h2>Reports</h2>${reports.length ? reports.map(r => `<div class="panel"><h3><a href="${page(c)}${esc(r.pid)}">${esc(r.user_username)}</a></h3><p>${esc(r.reason)}</p><p class="hint">${when(r.created_at)}</p>
      <div class="actions"><form method="post" action="${HERE}/reports/${r.id}/dismiss" class="inline">${csrfField(c)}<button class="btn sm ghost">Dismiss</button></form>${hide(r.pid, `r${r.id}`)}</div></div>`).join('') : '<p class="hint">No open reports.</p>'}` : ''}
    ${hidden.length ? `<h2>Hidden</h2>${hidden.map(r => `<div class="panel"><h3>${esc(r.user_username)}</h3><p>${esc(r.hidden_reason)}</p><p class="hint">Hidden by ${esc(r.hidden_by_name)} · ${when(r.hidden_at)}</p>
      <div class="actions"><form method="post" action="${HERE}/${esc(r.id)}/show" class="inline">${csrfField(c)}<button class="btn sm ghost">Show again</button></form></div></div>`).join('')}` : ''}`);
}

async function decide(c, approve) {
  if (!access(c).listings) return forbidden();
  const { ctx, p } = c, now = ctx.now(), why = approve ? null : reasonOf(c.form);
  const x = /^[a-f0-9]{32}$/.test(c.params.id) && await ctx.db.one('SELECT x.title, x.portfolio_id, p.user_discord_id FROM portfolio_projects x JOIN portfolios p ON p.id=x.portfolio_id WHERE x.id=?', [c.params.id]);
  if (!x) return missing();
  if (x.user_discord_id === p.id && !access(c).top) return done(HERE, 'Someone else has to check your own project.', 'err');
  const r = await ctx.db.exec("UPDATE portfolio_projects SET status=?, reviewer_id=?, reviewer_name=?, reviewed_at=?, reject_reason=? WHERE id=? AND status='queued'", [approve ? 'approved' : 'rejected', p.id, p.name, now, why, c.params.id]);
  if (Number(r.rowsAffected) !== 1) return done(HERE, 'That project was already decided.', 'err');
  await ctx.db.batch([
    audit(x.portfolio_id, 'staff', who(p), approve ? 'project.approved' : 'project.rejected', { project: c.params.id, reason: why }, now),
    userNotice(x.user_discord_id, x.portfolio_id, approve ? 'project.approved' : 'project.rejected', approve ? 'Your project is live' : 'Your project wasn’t approved', approve ? `“${x.title}” is on your portfolio now.` : `“${x.title}” wasn’t approved. Reason: ${why}`, approve ? `/portfolios/${x.portfolio_id}` : '/portfolios/mine', c.params.id, now),
    ...(approve ? [['UPDATE portfolios SET updated_at=? WHERE id=?', [now, x.portfolio_id]]] : []),
  ]);
  await deliverDms(ctx, x.portfolio_id).catch(() => {});
  return done(HERE, approve ? 'Approved. It’s live now.' : 'Rejected. They can see your reason.');
}

async function setHidden(c, hide) {
  if (!access(c).remove) return forbidden();
  const { ctx, p } = c, now = ctx.now(), why = hide ? reasonOf(c.form) : null, id = c.params.id;
  const r = await ctx.db.exec(`UPDATE portfolios SET hidden_at=?, hidden_by=?, hidden_by_name=?, hidden_reason=? WHERE id=? AND hidden_at IS ${hide ? '' : 'NOT '}NULL`, hide ? [now, p.id, p.name, why, id] : [null, null, null, null, id]);
  if (Number(r.rowsAffected) !== 1) return done(HERE, 'That was already done.', 'err');
  await ctx.db.batch([audit(id, 'staff', who(p), hide ? 'portfolio.hidden' : 'portfolio.shown', { reason: why }, now),
    ...(hide ? [["UPDATE portfolio_reports SET status='actioned', handled_by=?, handled_by_name=?, handled_at=? WHERE portfolio_id=? AND status='open'", [p.id, p.name, now, id]]] : [])]);
  return done(HERE, hide ? 'Hidden. The member sees your reason.' : 'It’s visible again.');
}

async function dismiss(c) {
  if (!access(c).history) return forbidden();
  const r = await c.ctx.db.exec("UPDATE portfolio_reports SET status='dismissed', handled_by=?, handled_by_name=?, handled_at=? WHERE id=? AND status='open'", [c.p.id, c.p.name, c.ctx.now(), Number(c.params.id) || 0]);
  return Number(r.rowsAffected) === 1 ? done(HERE, 'Report dismissed.') : done(HERE, 'That report was already handled.', 'err');
}
async function image(c) {
  if (!access(c).listings) return forbidden();
  const m = /^[a-f0-9]{32}$/.test(c.params.id) && await c.ctx.db.one('SELECT mime_type, data FROM portfolio_projects WHERE id=?', [c.params.id]);
  return m ? new Response(m.data, { headers: { ...PAGE_HEADERS, 'content-type': m.mime_type, 'content-security-policy': "default-src 'none'; sandbox", 'content-disposition': 'inline' } }) : missing();
}

/** The router needs these before /market/:type. */
export const portfolioRoutes = can => [
  ['GET', HERE, can, queue], ['GET', '/market/portfolio-image/:id', can, image],
  ['POST', `${HERE}/projects/:id/approve`, can, c => decide(c, true)], ['POST', `${HERE}/projects/:id/reject`, can, c => decide(c, false)],
  ['POST', `${HERE}/reports/:id/dismiss`, can, dismiss], ['POST', `${HERE}/:id/hide`, can, c => setHidden(c, true)], ['POST', `${HERE}/:id/show`, can, c => setHidden(c, false)],
];
