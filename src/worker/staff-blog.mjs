/** Blog: draft, submit, review, publish. Only approved posts ever reach the public site. */
import { esc } from './web.mjs';
import { renderMarkdown } from './markdown.mjs';
import { canView, canWork, canApprove } from './staff-permissions.mjs';
import { auditStmt, notifyStmt, lastId, withId } from './staff-data.mjs';
import { view, done, missing, text, url, intParam, UserError } from './staff-kit.mjs';
import { empty, pill, when, day, csrfField, confirm } from './staff-ui.mjs';

const STATUS = { draft: ['Draft', ''], submitted: ['Awaiting review', 'warn'], denied: ['Denied', 'bad'], published: ['Published', 'ok'], archived: ['Unpublished', ''] };
const TABS = [['mine', 'My posts'], ['submitted', 'Awaiting review'], ['published', 'Published'], ['denied', 'Denied']];
const mayView = p => canView(p, 'event'), mayWork = p => canWork(p, 'event');
const mine = (p, b) => b.author_id === p.id;
const mayEdit = (p, b) => mine(p, b) && ['draft', 'denied'].includes(b.status);
export const slugify = (title, id) => `${title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'post'}-${id}`;

async function list(c) {
  const { ctx, p } = c, tab = TABS.find(([k]) => k === c.url.searchParams.get('tab'))?.[0] ?? 'mine';
  const rows = tab === 'mine' ? await ctx.db.all('SELECT * FROM blog_posts WHERE author_id=? ORDER BY updated_at DESC LIMIT 100', [p.id])
    : await ctx.db.all('SELECT * FROM blog_posts WHERE status=? ORDER BY updated_at DESC LIMIT 100', [tab]);
  const body = `<h2>Blog</h2><p class="sub">Write posts in Markdown. A Senior or Head Event Team member reviews each one before it appears on the website.</p>
  <div class="bar-actions">${mayWork(p) ? '<a class="btn sm" href="/event/blog/new">Write a post</a>' : ''}</div>
  <nav class="tabs" aria-label="Blog posts">${TABS.map(([k, l]) => `<a href="/event/blog?tab=${k}"${k === tab ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav>
  ${rows.length ? `<div class="panel flush"><ul class="list">${rows.map(b => `<li><a class="row" href="/event/blog/${b.id}"><span><span class="t">${esc(b.title)}</span><br><span class="m">By ${esc(b.author_name)} · updated ${day(b.updated_at)}</span></span><span class="r">${pill(STATUS[b.status][0], STATUS[b.status][1])}</span></a></li>`).join('')}</ul></div>`
    : empty('docs', tab === 'mine' ? 'You haven’t written a post yet' : `No ${STATUS[tab][0].toLowerCase()} posts`, 'Posts show up here as they move through review.')}`;
  return view('Blog', 'blog', body);
}

const editor = (c, b) => view(b ? 'Edit post' : 'Write a post', 'blog', `<p class="hint"><a href="/event/blog">← Blog</a></p><h2>${b ? 'Edit your post' : 'Write a post'}</h2>
  <form class="stack wide" method="post" action="${b ? `/event/blog/${b.id}/edit` : '/event/blog/new'}">${csrfField(c)}
  <label>Title<input type="text" name="title" maxlength="120" required value="${esc(b?.title ?? '')}"></label>
  <label>Cover image <small>Optional. A link starting with https://</small><input type="url" name="cover_url" value="${esc(b?.cover_url ?? '')}"></label>
  <div class="editor"><label>Content <small>Markdown: headings, bold, italic, lists, links, images, quotes and code</small>
    <textarea name="content" maxlength="30000" data-preview-source data-csrf="${esc(c.csrf)}" required>${esc(b?.content ?? '')}</textarea></label>
    <div><b class="hint">Preview</b><div class="preview prose" data-preview-target>${renderMarkdown(b?.content ?? '') || '<p class="hint">Your post appears here as you type.</p>'}</div></div></div>
  <div class="bar-actions"><button class="btn sm" type="submit" name="then" value="save">Save draft</button><button class="ghost sm" type="submit" name="then" value="submit">Save and send for review</button></div></form>`, { markdown: true });

async function save(c, existing) {
  const { ctx, p, form } = c, now = ctx.now();
  const title = text(form, 'title', 'The title', { max: 120 }), content = text(form, 'content', 'The content', { max: 30000 });
  const cover = url(form, 'cover_url', 'The cover image', { optional: true });
  let id = existing?.id;
  if (existing) {
    if (!mayEdit(p, existing)) throw new UserError('You can only edit your own drafts and denied posts.');
    const res = await ctx.db.exec("UPDATE blog_posts SET title=?, cover_url=?, content=?, status='draft', updated_at=? WHERE id=? AND status IN ('draft','denied')", [title, cover, content, now, id]);
    if (!res.rowsAffected) throw new UserError('This post can no longer be edited.');
    await ctx.db.batch([auditStmt(p, 'blog.edit', 'blog', id, { title: existing.title }, { title }, now)]);
  } else {
    const [r] = await ctx.db.batch([
      ['INSERT INTO blog_posts (title, cover_url, content, author_id, author_name, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', [title, cover, content, p.id, p.name, now, now]],
      auditStmt(p, 'blog.create', 'blog', lastId('blog_posts'), null, { title }, now),
    ]);
    id = Number(r.lastInsertRowid);
  }
  if (form.get('then') === 'submit') { await submit(c, id); return done(`/event/blog/${id}`, 'Sent for review.'); }
  return done(`/event/blog/${id}`, 'Draft saved.');
}

async function submit(c, id) {
  const { ctx, p } = c, now = ctx.now();
  const b = await ctx.db.one('SELECT * FROM blog_posts WHERE id=?', [id]);
  if (!b || !mine(p, b)) throw new UserError('You can only submit your own posts.');
  const res = await ctx.db.exec("UPDATE blog_posts SET status='submitted', submitted_at=?, updated_at=? WHERE id=? AND status IN ('draft','denied')", [now, now, id]);
  if (!res.rowsAffected) throw new UserError('This post has already been submitted.');
  await ctx.db.batch([
    ['INSERT INTO blog_approvals (post_id, action, actor_id, actor_name, title, content, at) VALUES (?,?,?,?,?,?,?)', [id, 'submitted', p.id, p.name, b.title, b.content, now]],
    auditStmt(p, 'blog.submit', 'blog', id, { status: b.status }, { status: 'submitted' }, now),
  ]);
}

async function detail(c) {
  const { ctx, p } = c, id = intParam(c.params.id);
  const b = id && await ctx.db.one('SELECT * FROM blog_posts WHERE id=?', [id]);
  if (!b) return missing();
  const history = await ctx.db.all('SELECT id, action, actor_name, reason, at FROM blog_approvals WHERE post_id=? ORDER BY id', [id]);
  const approver = canApprove(p, 'event') && !mine(p, b);
  const actions = [
    mayEdit(p, b) && `<a class="btn sm" href="/event/blog/${id}/edit">Edit</a>`,
    mine(p, b) && ['draft', 'denied'].includes(b.status) && confirm(c, { id: 'submit', open: 'Send for review', title: 'Send for review?', text: 'A Senior or Head Event Team member will decide whether to publish it.', action: `/event/blog/${id}/submit`, confirmLabel: 'Send', button: 'ghost sm' }),
    b.status === 'submitted' && approver && confirm(c, { id: 'approve', open: 'Approve and publish', title: 'Publish this post?', text: 'It goes live on the website straight away, under the author’s name.', action: `/event/blog/${id}/approve`, confirmLabel: 'Publish' }),
    b.status === 'submitted' && approver && confirm(c, { id: 'deny', open: 'Deny', title: 'Deny this post?', text: 'The author is told why and can edit and resubmit.', action: `/event/blog/${id}/deny`, confirmLabel: 'Deny', danger: true, button: 'ghost sm', fields: '<label>Reason<textarea name="reason" maxlength="1000" required></textarea></label>' }),
    b.status === 'published' && canApprove(p, 'event') && confirm(c, { id: 'unpublish', open: 'Unpublish', title: 'Unpublish this post?', text: 'It disappears from the website. The post and its history stay on file.', action: `/event/blog/${id}/unpublish`, confirmLabel: 'Unpublish', danger: true, button: 'ghost sm' }),
  ].filter(Boolean);
  const body = `<p class="hint"><a href="/event/blog">← Blog</a></p><h2>${esc(b.title)}</h2>
  <p class="sub">${pill(STATUS[b.status][0], STATUS[b.status][1])} By ${esc(b.author_name)} · updated ${day(b.updated_at)}${b.published_at ? ` · published ${day(b.published_at)}` : ''}</p>
  ${actions.length ? `<div class="bar-actions">${actions.join('')}</div>` : ''}
  ${b.cover_url ? `<p><img src="${esc(b.cover_url)}" alt="" referrerpolicy="no-referrer" width="100%"></p>` : ''}
  <article class="panel prose">${renderMarkdown(b.content)}</article>
  <h3 class="sub-h">History</h3>${history.length ? `<ol class="timeline">${history.map(h => `<li><span class="when">${when(h.at)}</span><br>${esc({ submitted: 'Submitted for review', approved: 'Approved and published', denied: 'Denied', unpublished: 'Unpublished' }[h.action])} by ${esc(h.actor_name)}${h.reason ? `<br><span class="hint">${esc(h.reason)}</span>` : ''}</li>`).join('')}</ol>` : '<p class="hint">Not submitted yet.</p>'}`;
  return view(b.title, 'blog', body, { markdown: true });
}

export async function decidePost(c, id, decision) {
  const { ctx, p, form } = c, now = ctx.now();
  if (!canApprove(p, 'event')) throw new UserError('Only Senior and Head Event Team members can review posts.');
  const b = id && await ctx.db.one('SELECT * FROM blog_posts WHERE id=?', [id]);
  if (!b) return missing();
  if (b.status !== 'submitted') throw new UserError('This post has already been reviewed.');
  if (b.author_id === p.id) throw new UserError('You can’t review your own post.');
  const reason = text(form, 'reason', 'The reason', { max: 1000, optional: decision === 'approved' });
  const approved = decision === 'approved', slug = slugify(b.title, id);
  const res = approved
    ? await ctx.db.exec("UPDATE blog_posts SET status='published', slug=?, published_at=?, updated_at=? WHERE id=? AND status='submitted'", [slug, now, now, id])
    : await ctx.db.exec("UPDATE blog_posts SET status='denied', updated_at=? WHERE id=? AND status='submitted'", [now, id]);
  if (!res.rowsAffected) throw new UserError('This post has already been reviewed.');
  const A = lastId('blog_approvals');
  await ctx.db.batch([
    ['INSERT INTO blog_approvals (post_id, action, actor_id, actor_name, reason, title, content, at) VALUES (?,?,?,?,?,?,?,?)', [id, approved ? 'approved' : 'denied', p.id, p.name, reason, b.title, b.content, now]],
    auditStmt(p, approved ? 'blog.approve' : 'blog.deny', 'blog', id, { status: 'submitted' }, { status: approved ? 'published' : 'denied', reason }, now),
    notifyStmt(b.author_id, approved ? 'blog-approved' : 'blog-denied', approved ? 'Your blog post was published' : 'Your blog post was denied',
      approved ? `“${b.title}” is live on the website.` : `“${b.title}” was denied by ${p.name}: ${reason}`, `/event/blog/${id}`, withId(approved ? 'blog-approved:' : 'blog-denied:', A), now),
  ]);
  return done(String(form.get('return') ?? '').startsWith('/event/') ? String(form.get('return')) : `/event/blog/${id}`, approved ? 'Post published.' : 'Post denied.');
}

async function unpublish(c) {
  const { ctx, p } = c, id = intParam(c.params.id), now = ctx.now();
  const b = id && await ctx.db.one('SELECT * FROM blog_posts WHERE id=?', [id]);
  if (!b) return missing();
  const res = await ctx.db.exec("UPDATE blog_posts SET status='archived', updated_at=? WHERE id=? AND status='published'", [now, id]);
  if (!res.rowsAffected) throw new UserError('Only published posts can be unpublished.');
  await ctx.db.batch([
    ['INSERT INTO blog_approvals (post_id, action, actor_id, actor_name, title, content, at) VALUES (?,?,?,?,?,?,?)', [id, 'unpublished', p.id, p.name, b.title, b.content, now]],
    auditStmt(p, 'blog.unpublish', 'blog', id, { status: 'published' }, { status: 'archived' }, now),
  ]);
  return done(`/event/blog/${id}`, 'Post unpublished.');
}

const withPost = fn => async c => { const id = intParam(c.params.id); const b = id && await c.ctx.db.one('SELECT * FROM blog_posts WHERE id=?', [id]); return b ? fn(c, b) : missing(); };

export const routes = [
  ['GET', '/event/blog', { can: mayView }, list],
  ['GET', '/event/blog/new', { can: mayWork }, c => editor(c)],
  ['POST', '/event/blog/new', { can: mayWork }, c => save(c)],
  ['GET', '/event/blog/:id', { can: mayView }, detail],
  ['GET', '/event/blog/:id/edit', { can: mayWork }, withPost((c, b) => (mayEdit(c.p, b) ? editor(c, b) : missing()))],
  ['POST', '/event/blog/:id/edit', { can: mayWork }, withPost((c, b) => save(c, b))],
  ['POST', '/event/blog/:id/submit', { can: mayWork }, async c => { const id = intParam(c.params.id); if (!id) return missing(); await submit(c, id); return done(`/event/blog/${id}`, 'Sent for review.'); }],
  ['POST', '/event/blog/:id/approve', { can: p => canApprove(p, 'event') }, c => decidePost(c, intParam(c.params.id), 'approved')],
  ['POST', '/event/blog/:id/deny', { can: p => canApprove(p, 'event') }, c => decidePost(c, intParam(c.params.id), 'denied')],
  ['POST', '/event/blog/:id/unpublish', { can: p => canApprove(p, 'event') }, unpublish],
];
