/**
 * Documents. For now this page is a placeholder.
 *
 * Documents will be written and published in a separate management site (manage.devlounge.cc) by authorised
 * administrators: Markdown, categories, visibility. The portal will only DISPLAY what was published there, so
 * there is deliberately no editing, no document table and no sample content in this repository.
 *
 * `loadDocuments` is the single seam for that future integration. Replace its body with a read of the
 * management system's published documents (an HTTP API or a shared read-only table) and return
 * { state: 'ready', documents: [{ title, category, summary, href, updatedAt }] }.
 */
import { view } from './staff-kit.mjs';
import { empty } from './staff-ui.mjs';

export async function loadDocuments(_ctx, _principal) {
  return { state: 'not-configured', documents: [] };
}

async function documents(c) {
  const result = await loadDocuments(c.ctx, c.p);
  const body = `<h2>Documents</h2><p class="sub">Guidelines and resources for DevLounge staff.</p>
  ${result.state === 'ready' && result.documents.length ? '' : empty('docs', 'Coming Soon', 'This space is being prepared. Staff documents, guidelines and internal resources will be available here soon.')}`;
  return view('Documents', 'documents', body);
}

export const routes = [['GET', '/documents', {}, documents]];
