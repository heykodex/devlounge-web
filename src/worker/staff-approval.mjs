/** Approval: everything waiting for a Senior or Head Event Team decision, in one place. */
import { esc } from './web.mjs';
import { canApprove } from './staff-permissions.mjs';
import { view } from './staff-kit.mjs';
import { empty, day, csrfField } from './staff-ui.mjs';

const TABS = [['events', 'Event Ideas'], ['qotds', 'QOTDs'], ['blogs', 'Blog Posts']];

async function approval(c) {
  const { ctx, p } = c, tab = TABS.find(([k]) => k === c.url.searchParams.get('tab'))?.[0] ?? 'events';
  const [events, qotds, blogs] = await Promise.all([
    ctx.db.all("SELECT id, name title, organizer_id author_id, organizer_name author, created_at at, description FROM events WHERE status='pending' ORDER BY id"),
    ctx.db.all("SELECT id, question title, author_id, author_name author, updated_at at, tag description FROM qotds WHERE status='submitted' ORDER BY id"),
    ctx.db.all("SELECT id, title, author_id, author_name author, submitted_at at, substr(content,1,160) description FROM blog_posts WHERE status='submitted' ORDER BY id"),
  ]);
  const sets = { events, qotds, blogs }, base = { events: '/event/events', qotds: '/event/qotds', blogs: '/event/blog' }[tab];
  const rows = sets[tab];
  const body = `<h2>Approval</h2><p class="sub">Nothing goes live until one of you decides. You can’t decide on your own work.</p>
  <nav class="tabs" aria-label="Approval">${TABS.map(([k, l]) => `<a href="/event/approval?tab=${k}"${k === tab ? ' aria-current="page"' : ''}>${l}${sets[k].length ? ` (${sets[k].length})` : ''}</a>`).join('')}</nav>
  ${rows.length ? `<div class="panel flush"><ul class="list">${rows.map(r => `<li class="row"><span><a class="t" href="${base}/${r.id}">${esc(r.title)}</a><br><span class="m">By ${esc(r.author)} · ${day(r.at)}${r.description ? ` · ${esc(r.description.slice(0, 120))}` : ''}</span></span>
    <span class="r">${r.author_id === p.id ? '<span class="hint">Your own, someone else decides</span>' : `
      <form class="inline" method="post" action="${base}/${r.id}/approve">${csrfField(c)}<input type="hidden" name="return" value="/event/approval?tab=${tab}"><button class="btn sm" type="submit">Approve</button></form>
      <details class="quick-deny"><summary class="ghost sm">Deny</summary>
        <form class="stack" method="post" action="${base}/${r.id}/deny">${csrfField(c)}<input type="hidden" name="return" value="/event/approval?tab=${tab}">
          <label>Reason, sent to the author<textarea name="reason" maxlength="1000" rows="2" required></textarea></label><button class="btn sm danger" type="submit">Deny</button></form></details>`}</span></li>`).join('')}</ul></div>`
    : empty('check', 'Nothing waiting', `There are no ${TABS.find(([k]) => k === tab)[1].toLowerCase()} to review.`)}`;
  return view('Approval', 'approval', body);
}

export const routes = [['GET', '/event/approval', { can: p => canApprove(p, 'event') }, approval]];
