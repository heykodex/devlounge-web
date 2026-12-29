/** The dashboard: one router, one permission check, one CSRF check, for every page. */
import { routes as appealRoutes } from './staff-appeals.mjs';
import { fromOwnSite } from './util.mjs';
import { cookies, cookie } from './auth.mjs';
import { renderMarkdown } from './markdown.mjs';
import { DEPARTMENTS } from './staff-permissions.mjs';
import { touchActivity, unreadCount } from './staff-data.mjs';
import { layout } from './staff-ui.mjs';
import { FLASH, PAGE_HEADERS, view, done, forbidden, missing, UserError } from './staff-kit.mjs';
export { PAGE_HEADERS };
import { routes as taskRoutes } from './staff-tasks.mjs';
import { routes as documentRoutes } from './staff-documents.mjs';
import { routes as notificationRoutes } from './staff-notifications.mjs';
import { routes as moderatorRoutes } from './staff-moderator.mjs';
import { routes as verificationRoutes } from './staff-verification.mjs';
import { routes as eventRoutes } from './staff-event.mjs';
import { routes as qotdRoutes } from './staff-qotd.mjs';
import { routes as winnerRoutes } from './staff-winners.mjs';
import { routes as blogRoutes } from './staff-blog.mjs';
import { routes as approvalRoutes } from './staff-approval.mjs';
import { routes as ticketRoutes } from './staff-tickets.mjs';
import { routes as announcementRoutes } from './staff-announcements.mjs';
import { routes as chatRoutes } from './staff-chat.mjs';
import { routes as notifySettingsRoutes } from './staff-notify-settings.mjs';
import { GIF_HOSTS, routes as gifRoutes } from './staff-gifs.mjs';
import { routes as emojiRoutes } from './staff-emoji.mjs';
import { pushApi } from './staff-delivery.mjs';
import { routes as marketRoutes } from './staff-marketplace.mjs';

export const ROUTES = [...taskRoutes, ...documentRoutes, ...notificationRoutes, ...moderatorRoutes, ...verificationRoutes, ...eventRoutes, ...qotdRoutes, ...winnerRoutes, ...blogRoutes, ...approvalRoutes, ...appealRoutes, ...marketRoutes, ...ticketRoutes, ...announcementRoutes, ...chatRoutes, ...notifySettingsRoutes, ...gifRoutes, ...emojiRoutes];
export const registerRoutes = more => ROUTES.push(...more);

export const knownPath = path => ROUTES.some(r => r[0] === 'GET' && matcher(r[1]).test(path));
const compile = pattern => new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`);
const compiled = new Map();
const matcher = pattern => compiled.get(pattern) ?? compiled.set(pattern, compile(pattern)).get(pattern);

const csp = (markdown, gifs) => `default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; font-src 'self'; img-src 'self' data: https://cdn.discordapp.com${markdown ? ' https:' : gifs ? ` ${GIF_HOSTS}` : ''}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

/** Pull out the person's one-time message, if any. */
function takeFlash(request) {
  try { const raw = cookies(request)[FLASH]; if (!raw) return null; const f = JSON.parse(decodeURIComponent(raw)); return f?.m ? { t: f.t === 'err' ? 'err' : 'ok', m: String(f.m).slice(0, 300) } : null; } catch { return null; }
}

export async function dashboard(ctx, request, url, who) {
  const path = url.pathname.replace(/(.)\/$/, '$1'), method = request.method === 'HEAD' ? 'GET' : request.method;
  const p = who.principal, headers = new Headers(PAGE_HEADERS);
  const withCookies = res => { (who.setCookies ?? []).forEach(c => res.headers.append('set-cookie', c)); return res; };

  // The Markdown preview: same renderer as publishing, so the preview is exactly what will be shown.
  if (path === '/api/markdown' && method === 'POST') {
    if (request.headers.get('x-csrf') !== who.csrf || request.headers.get('origin') !== ctx.config.staffUrl) return withCookies(new Response('Forbidden', { status: 403, headers }));
    const source = await request.text();
    if (source.length > 60000) return withCookies(new Response('Too long', { status: 413, headers }));
    headers.set('content-type', 'text/html; charset=utf-8');
    return withCookies(new Response(renderMarkdown(source), { headers }));
  }

  // Push notifications: from the settings page and from the browser's own background script.
  if (path === '/api/push' && method === 'POST') {
    if (request.headers.get('origin') !== ctx.config.staffUrl || !request.headers.get('content-type')?.startsWith('application/json')) return withCookies(new Response('Forbidden', { status: 403, headers }));
    const input = await request.json().catch(() => null);
    const { status = 200, body } = await pushApi(ctx, p.id, { action: input?.action, endpoint: input?.endpoint });
    return withCookies(Response.json(body, { status, headers }));
  }

  let route, params;
  let sawPath = false;
  for (const r of ROUTES) {
    const m = path.match(matcher(r[1]));
    if (!m) continue;
    sawPath = true;
    if (r[0] === method) { route = r; params = m.groups ?? {}; break; }
  }
  if (!route) return withCookies(await render(ctx, who, sawPath ? { ...missing(), status: 405 } : missing(), url, request, headers, true));
  const [, , { can } = {}, handler] = route;
  const c = { ctx, request, url, p, csrf: who.csrf, params, form: null, flash: takeFlash(request), titleLine: who.titleLine };
  if (can && !can(p, params)) return withCookies(await render(ctx, who, forbidden(), url, request, headers, false, c));

  if (method === 'POST') {
    if (!fromOwnSite(request, ctx.config.staffUrl)) return withCookies(new Response('Forbidden', { status: 403, headers }));
    try { c.form = await request.formData(); } catch { return withCookies(new Response('Bad request', { status: 400, headers })); }
    if (c.form.get('csrf') !== who.csrf) return withCookies(new Response('Forbidden', { status: 403, headers }));
  }
  let result;
  try { result = await handler(c); }
  catch (e) {
    if (!(e instanceof UserError)) throw e;
    // Send them back where they were, with the reason.
    const back = method === 'POST' ? (new URL(request.headers.get('referer') ?? url, url).origin === url.origin ? new URL(request.headers.get('referer') ?? url).pathname + new URL(request.headers.get('referer') ?? url).search : url.pathname) : url.pathname;
    result = done(back, e.message, 'err');
  }
  if (result instanceof Response) {
    if (c.flash) result.headers.append('set-cookie', cookie(FLASH, '', 0));
    return withCookies(result);
  }
  return withCookies(await render(ctx, who, result, url, request, headers, false, c));
}

async function render(ctx, who, v, url, request, headers, _unused, c = null) {
  const p = who.principal;
  c ??= { ctx, request, url, p, csrf: who.csrf, flash: takeFlash(request), titleLine: who.titleLine };
  const welcome = request.method !== 'POST' && await touchActivity(ctx, p, ctx.config.welcomeHours);
  c.welcome = welcome;
  const [unread, open] = await Promise.all([
    unreadCount(ctx, p.id),
    ctx.db.one("SELECT COUNT(*) n FROM staff_tasks t JOIN task_assignments a ON a.task_id=t.id WHERE a.assignee_id=? AND t.status='incomplete'", [p.id]),
  ]);
  c.unread = unread; c.open = Number(open.n);
  const page = layout(c, v);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('content-security-policy', csp(page.markdown, /^\/team\/[a-z-]+\/chat$/.test(url.pathname.replace(/\/$/, ''))));
  if (c.flash) headers.append('set-cookie', cookie(FLASH, '', 0));
  return new Response(request.method === 'HEAD' ? null : page.html, { status: page.status, headers });
}

export { DEPARTMENTS };
