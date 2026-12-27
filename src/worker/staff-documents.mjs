/** Documents: guides for one team or for all staff, written in Markdown by whoever runs that team. */
import { esc } from './web.mjs';
import { renderMarkdown } from './markdown.mjs';
import { DOCUMENT_AUDIENCES, canReadDocuments, canWriteDocuments } from './staff-permissions.mjs';
import { auditStmt, lastId } from './staff-data.mjs';
import { view, done, missing, text, intParam, UserError } from './staff-kit.mjs';
import { empty, pill, day, csrfField, confirm, notice } from './staff-ui.mjs';

const MAX = 30000;
const nameOf = audience => DOCUMENT_AUDIENCES[audience].name;
const readable = p => Object.keys(DOCUMENT_AUDIENCES).filter(a => canReadDocuments(p, a));
const writable = p => Object.keys(DOCUMENT_AUDIENCES).filter(a => canWriteDocuments(p, a));
/** Drafts are only for the people who can edit them. */
const maySee = (p, d) => canWriteDocuments(p, d.audience) || (d.status === 'published' && canReadDocuments(p, d.audience));

async function list(c) {
  const { ctx, p } = c, audiences = readable(p), write = writable(p);
  const rows = (await ctx.db.all(`SELECT id, audience, title, status, updated_by_name, updated_at FROM staff_documents
    WHERE audience IN (${audiences.map(() => '?').join(',')}) ORDER BY title COLLATE NOCASE, id`, audiences)).filter(d => maySee(p, d));
  const row = d => `<li><a class="row" href="/documents/${d.id}"><span><span class="t">${esc(d.title)}</span><br><span class="m">Updated ${day(d.updated_at)} by ${esc(d.updated_by_name)}</span></span><span class="r">${d.status === 'draft' ? pill('Draft', 'warn') : ''}</span></a></li>`;
  const button = write.length ? '<a class="btn sm" href="/documents/new">Write a document</a>' : '';
  const sections = audiences.map(a => [a, rows.filter(d => d.audience === a)]).filter(([, docs]) => docs.length);
  return view('Documents', 'documents', `<h2>Documents</h2><p class="sub">Guidelines and resources for DevLounge staff.</p>
  ${rows.length ? `${button ? `<div class="bar-actions">${button}</div>` : ''}${sections.map(([a, docs]) => `<h3 class="sub-h">${esc(nameOf(a))}</h3><div class="panel flush"><ul class="list">${docs.map(row).join('')}</ul></div>`).join('')}`
    : empty('docs', 'No documents yet', write.length ? 'Write the first one. You choose who can read it.' : 'Guides from your Department Head show up here.', button)}`);
}

async function read(c, d) {
  const { p } = c, may = canWriteDocuments(p, d.audience);
  return view(d.title, 'documents', `<p class="hint"><a href="/documents">← Documents</a></p><h2>${esc(d.title)}</h2>
  <p class="sub">${pill(nameOf(d.audience), 'blue')} ${d.status === 'draft' ? `${pill('Draft', 'warn')} ` : ''}Updated ${day(d.updated_at)} by ${esc(d.updated_by_name)}</p>
  ${may ? `<div class="bar-actions"><a class="btn sm" href="/documents/${d.id}/edit">Edit</a>${confirm(c, { id: 'delete', open: 'Delete', title: 'Delete this document?', text: 'It’s gone for everyone and can’t be brought back. To hide it instead, edit it and save it as a draft.', action: `/documents/${d.id}/delete`, confirmLabel: 'Delete', danger: true, button: 'ghost sm' })}</div>` : ''}
  <article class="panel prose doc">${renderMarkdown(d.body)}</article>`, { markdown: true });
}

/** `d` is what to fill in. It has no id when the document is new. */
function editor(c, d = {}, { warning = '', status = 200 } = {}) {
  const choices = writable(c.p), action = d.id ? `/documents/${d.id}/edit` : '/documents/new';
  return view(d.id ? 'Edit document' : 'Write a document', 'documents', `<p class="hint"><a href="${d.id ? `/documents/${d.id}` : '/documents'}">← ${d.id ? 'Back to the document' : 'Documents'}</a></p>
  <h2>${d.id ? 'Edit document' : 'Write a document'}</h2>${warning ? notice(esc(warning)) : ''}
  <form class="stack wide" method="post" action="${action}">${csrfField(c)}${d.id ? `<input type="hidden" name="version" value="${Number(d.version)}">` : ''}
  <label>Title<input type="text" name="title" maxlength="120" required value="${esc(d.title ?? '')}"></label>
  <label>Who can read it<select name="audience" required>${choices.map(a => `<option value="${a}"${a === d.audience ? ' selected' : ''}>${esc(nameOf(a))}</option>`).join('')}</select></label>
  <div class="editor"><label>Text <small># Heading, **bold**, - list, 1. steps, [link](https://…)</small>
    <textarea name="body" maxlength="${MAX}" data-preview-source data-csrf="${esc(c.csrf)}" required>${esc(d.body ?? '')}</textarea></label>
    <div><b class="hint">Preview</b><div class="preview prose doc" data-preview-target>${renderMarkdown(d.body ?? '') || '<p class="hint">Your document appears here as you type.</p>'}</div></div></div>
  <div class="bar-actions"><button class="btn sm" type="submit" name="then" value="publish">${d.status === 'published' ? 'Save' : 'Publish'}</button><button class="ghost sm" type="submit" name="then" value="draft">${d.status === 'published' ? 'Hide as a draft' : 'Save as a draft'}</button></div></form>`, { markdown: true, status });
}

async function save(c, existing) {
  const { ctx, p, form } = c, now = ctx.now();
  const title = text(form, 'title', 'The title', { max: 120 }), body = text(form, 'body', 'The text', { max: MAX });
  const audience = String(form.get('audience') ?? ''), status = form.get('then') === 'publish' ? 'published' : 'draft';
  if (!writable(p).includes(audience)) throw new UserError('You can’t write documents for that team.');
  const message = status === 'published' ? `Saved. ${nameOf(audience)} can read it.` : 'Saved as a draft. Only people who can edit it see it.';
  if (!existing) {
    const [r] = await ctx.db.batch([
      ['INSERT INTO staff_documents (audience, title, body, status, author_id, author_name, updated_by_name, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', [audience, title, body, status, p.id, p.name, p.name, now, now]],
      auditStmt(p, 'document.create', 'document', lastId('staff_documents'), null, { title, audience, status }, now),
    ]);
    return done(`/documents/${Number(r.lastInsertRowid)}`, message);
  }
  const res = await ctx.db.exec('UPDATE staff_documents SET audience=?, title=?, body=?, status=?, updated_by_name=?, updated_at=?, version=version+1 WHERE id=? AND version=? AND audience=?',
    [audience, title, body, status, p.name, now, existing.id, intParam(String(form.get('version') ?? '')) ?? 0, existing.audience]);
  if (!res.rowsAffected) {
    // Someone else saved first. Keep what this person wrote on the page, and let them decide.
    const latest = await ctx.db.one('SELECT * FROM staff_documents WHERE id=?', [existing.id]);
    if (!latest || !canWriteDocuments(p, latest.audience)) return missing();
    return editor(c, { ...latest, title, body, audience }, { status: 409, warning: `${latest.updated_by_name} changed this document while you were editing. Your text is still here, but saving it now replaces theirs. Open the document in another tab to compare.` });
  }
  await ctx.db.batch([auditStmt(p, 'document.edit', 'document', existing.id, { title: existing.title, audience: existing.audience, status: existing.status }, { title, audience, status }, now)]);
  return done(`/documents/${existing.id}`, message);
}

async function remove(c, d) {
  await c.ctx.db.batch([
    ['DELETE FROM staff_documents WHERE id=?', [d.id]],
    auditStmt(c.p, 'document.delete', 'document', d.id, { title: d.title, audience: d.audience, status: d.status }, null, c.ctx.now()),
  ]);
  return done('/documents', 'Document deleted.');
}

/** Loads the document. Someone who may not see it gets the same page as for one that doesn't exist. */
const withDocument = (allowed, fn) => async c => {
  const id = intParam(c.params.id), d = id && await c.ctx.db.one('SELECT * FROM staff_documents WHERE id=?', [id]);
  return d && Object.hasOwn(DOCUMENT_AUDIENCES, d.audience) && allowed(c.p, d) ? fn(c, d) : missing();
};
const mayEdit = (p, d) => canWriteDocuments(p, d.audience), writer = { can: p => writable(p).length > 0 };

export const routes = [
  ['GET', '/documents', {}, list],
  ['GET', '/documents/new', writer, c => editor(c)],
  ['POST', '/documents/new', writer, c => save(c)],
  ['GET', '/documents/:id', {}, withDocument(maySee, read)],
  ['GET', '/documents/:id/edit', writer, withDocument(mayEdit, (c, d) => editor(c, d))],
  ['POST', '/documents/:id/edit', writer, withDocument(mayEdit, save)],
  ['POST', '/documents/:id/delete', writer, withDocument(mayEdit, remove)],
];
