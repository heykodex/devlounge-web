/**
 * /cross-posting: the DevLounge Network dashboard. The network has its own database and API; this only shows it.
 * Every permission is decided by that API, so nothing here can grant access.
 */
import { cookie, cookies, currentSession, redirect } from './auth.mjs';
import { fromOwnSite, UserError } from './util.mjs';
import { signActorToken } from './network-token.mjs';
import * as pages from './network-pages.mjs';
import { GUIDES, VIDEO } from './network-docs.mjs';
import * as web from './web.mjs';

const BASE = '/cross-posting', FLASH = '__Host-dl_net';
const PATH = /^\/cross-posting(\/[A-Za-z0-9-]+){0,3}(\?[\w=&%.+-]{0,300})?$/;

/** An answer from the network that isn't a success. `safe` messages were written for the person who caused them. */
class NetworkError extends Error {
  constructor(status, message) { super(message); this.status = status; this.safe = status >= 400 && status < 500 && status !== 401; }
}

/** The address must be HTTPS, except on this computer, because requests carry a signed token. */
export function networkConfig(env) {
  const url = String(env.NETWORK_API_URL ?? '').replace(/\/$/, ''), secret = String(env.NETWORK_API_SECRET ?? '');
  return secret.length >= 32 && /^(https:\/\/[^/?#@]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(url) ? { url, secret } : null;
}

const connect = (ctx, session) => async (method, path, body) => {
  const { url, secret } = ctx.config.network;
  const headers = { accept: 'application/json' };
  if (session) headers.authorization = `Bearer ${await signActorToken(secret, session.discord_id, ctx.now() * 1000)}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res, data;
  try {
    res = await ctx.fetch(url + path, { method, headers, redirect: 'manual', signal: AbortSignal.timeout(8000), ...(body !== undefined && { body: JSON.stringify(body) }) });
    data = await res.json();
  } catch (e) {
    console.error('network api', method, path.split('?')[0], e.message);
    throw new NetworkError(503, 'The network could not be reached.');
  }
  if (res.ok) return data;
  if (res.status === 401) console.error('network api: refused our signature. Check NETWORK_API_SECRET.');
  const fields = [...new Set(data?.error?.fields?.map(f => f.path.split('.')[0].replace(/_/g, ' ')).filter(Boolean))];
  throw new NetworkError(res.status, fields.length ? `Something isn’t filled in correctly. Check: ${fields.join(', ')}.` : data?.error?.message ?? 'The network did not answer properly.');
};

// ---- pages ----
const ROUTES = [
  ['', pages.home], ['/apply', pages.apply], ['/communities', pages.communities], ['/communities/:id', pages.community],
  ['/listings', pages.listings], ['/listings/:id', pages.listing], ['/rules', pages.rules], ['/moderation', pages.moderation], ['/analytics', pages.analytics],
  ['/admin/applications', pages.applications], ['/admin/delivery', pages.delivery], ['/admin/announcements', pages.announcements],
  ['/admin/settings', pages.settings], ['/admin/people', pages.people], ['/admin/audit', pages.auditLog],
].map(([path, view]) => [new RegExp(`^${path.replace(':id', '([A-Za-z0-9-]{1,40})')}$`), view]);

const flashOf = request => { try { return JSON.parse(decodeURIComponent(cookies(request)[FLASH] ?? '')); } catch { return null; } };

export async function handleNetwork(ctx, request, url, path) {
  const session = await currentSession(ctx, request), configured = !!ctx.config.network;
  const site = { ...ctx, shell: async () => (await ctx.shell()).replace('</head>', '<link rel="stylesheet" href="/network.css">\n</head>').replace('class="app-main wrap"', 'class="app-main wrap net-main"') };
  if (request.method === 'POST') return path === `${BASE}/do` && configured ? submit(ctx, request, session) : new Response('Method not allowed', { status: 405 });
  if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 });

  const sub = path.slice(BASE.length);
  const api = configured ? connect(ctx, session) : null;
  const n = { url, sub, session, api, now: ctx.now() * 1000, me: null, publicInfo: null, here: path + url.search, flash: flashOf(request), configured };
  const show = async (view, status = 200) => {
    const res = await web.page(site, `${view.title} | Cross-posting`, pages.layout(n, view), { status, session });
    if (n.flash) res.headers.append('set-cookie', cookie(FLASH, '', 0));
    return res;
  };
  const problem = (status, title, text) => show({ title, body: pages.notice(title, text) }, status);

  // Guides and the introduction work for everyone, even when the network is down or not connected yet.
  const guide = sub.match(/^\/docs(?:\/([a-z-]+))?$/);
  if (guide || sub === '/policy' || (!sub && !(configured && session))) {
    if (configured) n.publicInfo = await connect(ctx, null)('GET', '/public').catch(() => null);
    if (sub && session && configured) n.me = await api('GET', '/v1/me').catch(() => null);
    if (sub === '/policy') return show(pages.policy());
    if (!guide) return show(pages.landing(n));
    const doc = GUIDES.find(g => g.slug === (guide[1] ?? GUIDES[0].slug));
    if (!doc) return problem(404, 'Nothing here', 'That guide doesn’t exist.');
    const res = await show(pages.guide(n, doc));
    if (doc.body.includes('<video')) res.headers.set('content-security-policy', `${res.headers.get('content-security-policy')}; media-src 'self'`);
    return res;
  }
  const route = ROUTES.map(([re, view]) => ({ match: sub.match(re), view })).find(r => r.match);
  if (!route) return problem(404, 'Nothing here', 'That page doesn’t exist.');
  if (!configured) return problem(503, 'Not connected yet', 'The dashboard isn’t connected to DevLounge Network yet. The guides are ready to read.');
  if (!session) return redirect(`/signup?return=${encodeURIComponent(path)}`);
  try {
    n.me = await api('GET', '/v1/me');
    return await show(await route.view(n, ...route.match.slice(1)));
  } catch (e) {
    if (!(e instanceof NetworkError)) throw e;
    if (e.status === 403) return problem(403, 'No access', 'Your Discord account doesn’t have access to this.');
    if (e.status === 404) return problem(404, 'Nothing here', 'That doesn’t exist, or you don’t have access to it.');
    if (e.status === 429) return problem(429, 'Slow down', 'Too many requests. Try again in a minute.');
    if (e.status === 400) return problem(400, 'That didn’t work', 'Something in the address isn’t valid. Go back and try again.');
    return problem(503, 'The network isn’t answering', 'DevLounge Network can’t be reached right now. Nothing has been lost. Try again in a minute.');
  }
}

// ---- actions ----
/** Reads form values. IDs only ever become one part of a path; the API checks what they refer to. */
class Form {
  constructor(data) { this.data = data; }
  text(name) { const v = this.data.get(name); return typeof v === 'string' ? v.trim().replace(/\r\n/g, '\n') : ''; }
  on(name) { return this.data.get(name) === 'on'; }
  yes(name) { return this.text(name) === 'yes'; }
  id(name) { const v = this.text(name); if (!/^[A-Za-z0-9_-]{1,40}$/.test(v)) throw new UserError('Choose an option from the list.'); return v; }
  user(name) { const v = this.text(name); if (!/^\d{15,21}$/.test(v)) throw new UserError('Enter a Discord ID. It is a long number.'); return v; }
  number(name) { const v = this.text(name); if (!/^\d{1,6}$/.test(v)) throw new UserError('Enter a whole number.'); return Number(v); }
  must(name, message) { if (!this.on(name)) throw new UserError(message); }
}
const CONFIRM = 'Tick the box to confirm.';
const own = f => `/v1/partners/${f.id('partner')}`, listing = f => `/v1/listings/${f.id('listing')}`;

/** Every change the dashboard can make. Each returns the message to show, and optionally where to go. */
const ACTIONS = {
  apply: async (api, f, session) => {
    f.must('agree', 'Read the Marketplace Standard and tick the box to agree.');
    const guildId = f.text('otherGuild') || f.text('guild');
    if (!/^\d{15,21}$/.test(guildId)) throw new UserError('Choose a server, or enter its server ID.');
    const { id } = await api('POST', '/v1/partners', { guildId, message: f.text('message'), policyVersion: f.number('policy'), userName: session.username });
    return { to: `${BASE}/communities/${id}`, text: 'Application sent. You can set up your channels while DevLounge reviews it.' };
  },
  channelAdd: async (api, f) => { await api('POST', `${own(f)}/channels`, { channelId: f.id('channel'), direction: f.id('direction'), category: f.text('category') || null }); return 'Channel connected.'; },
  channelRemove: async (api, f) => { await api('DELETE', `${own(f)}/channels/${f.id('channel')}`); return 'Channel disconnected.'; },
  reviewChannel: async (api, f) => { await api('PATCH', `${own(f)}/settings`, { review_channel_id: f.text('channel') || null }); return 'Review channel saved.'; },
  contactChannel: async (api, f) => { await api('PATCH', `${own(f)}/settings`, { contact_channel_id: f.text('channel') || null }); return 'Contact channel saved.'; },
  listingCards: async (api, f) => { const on = f.yes('on'); await api('PATCH', `${own(f)}/settings`, { listing_cards: on }); return on ? 'Listing cards are on.' : 'Listing cards are off. Cards already posted stay up.'; },
  reviewerAdd: async (api, f) => { await api('PUT', `${own(f)}/moderators/${f.user('user')}`); return 'Reviewer added.'; },
  reviewerRemove: async (api, f) => { await api('DELETE', `${own(f)}/moderators/${f.user('user')}`); return 'Reviewer removed.'; },
  sharing: async (api, f) => { await api('PATCH', `${own(f)}/settings`, Object.fromEntries(['inbound', 'outbound', 'network_wide', 'inbound_approval', 'outbound_approval'].map(k => [k, f.on(k)]))); return 'Sharing settings saved.'; },
  localRules: async (api, f) => { await api('PATCH', `${own(f)}/settings`, { local_rules: f.text('rules') }); return 'Your rules are saved.'; },
  categories: async (api, f) => {
    const [all, { categories }] = await Promise.all([api('GET', '/v1/categories'), api('GET', own(f))]);
    let changed = 0;
    for (const { slug } of all.filter(c => c.enabled)) {
      const before = categories.find(c => c.category === slug), next = { inbound: f.on(`in-${slug}`), outbound: f.on(`out-${slug}`) };
      if (!!before?.inbound === next.inbound && !!before?.outbound === next.outbound) continue;
      await api('PUT', `${own(f)}/categories/${slug}`, next); changed++;
    }
    return changed ? 'Categories saved.' : 'Nothing to change.';
  },
  rule: async (api, f) => { await api('PUT', `${own(f)}/rules/${f.id('other')}`, { direction: f.id('direction'), mode: f.id('mode') }); return f.text('mode') === 'clear' ? 'Rule removed.' : 'Rule saved.'; },
  goLive: async (api, f) => { f.must('confirm', CONFIRM); await api('PATCH', `${own(f)}/settings`, { test_mode: false }); return 'You are live. New listings can now be shared.'; },
  testMode: async (api, f) => { await api('PATCH', `${own(f)}/settings`, { test_mode: true }); return 'Test mode is on. New listings are checked but not shared.'; },
  pause: async (api, f) => { await api('POST', `${own(f)}/pause`); return 'Sharing is paused.'; },
  resume: async (api, f) => { await api('POST', `${own(f)}/resume`); return 'Sharing is running again.'; },
  disconnect: async (api, f) => { f.must('confirm', CONFIRM); await api('POST', `${own(f)}/disconnect`, { confirm: true, purge: f.on('purge') }); return { to: `${BASE}/communities`, text: 'Disconnected. Copies are being taken down.' }; },

  withdraw: async (api, f) => { f.must('confirm', CONFIRM); await api('POST', `${listing(f)}/withdraw`); return 'Withdrawn. Copies are being taken down.'; },
  report: async (api, f) => { await api('POST', `${listing(f)}/report`, { violation: f.id('violation'), detail: f.text('detail') }); return 'Report sent. A person will look at it.'; },
  appeal: async (api, f) => { await api('POST', `${listing(f)}/appeal`, { body: f.text('body') }); return 'Appeal sent. A person will look at it.'; },
  metadata: async (api, f) => {
    const day = f.text('expires'), body = { category: f.id('category') };
    if (day) { if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new UserError('Choose a date.'); body.expiresAt = Date.parse(`${day}T23:59:59Z`); }
    await api('PATCH', listing(f), body); return 'Listing details saved.';
  },
  decide: async (api, f) => {
    const decision = f.id('decision');
    if (!['approve', 'reinstate'].includes(decision)) f.must('confirm', CONFIRM);
    const violation = f.text('violation'), reason = f.text('reason');
    const r = await api('POST', `${listing(f)}/decision`, { decision, ...(violation && { violation }), ...(reason && { reason }) });
    return `Saved. This listing is now ${r.status}.`;
  },
  incoming: async (api, f) => { await api('POST', `/v1/destinations/${f.id('destination')}/decision`, { approve: f.yes('approve') }); return f.yes('approve') ? 'Approved. It will appear in your server shortly.' : 'Declined for your server.'; },
  resolveReport: async (api, f) => { if (f.yes('uphold')) f.must('confirm', CONFIRM); await api('POST', `/v1/admin/reports/${f.id('report')}`, { uphold: f.yes('uphold') }); return f.yes('uphold') ? 'Report upheld and the listing removed.' : 'Report dismissed.'; },
  resolveAppeal: async (api, f) => { await api('POST', `/v1/admin/appeals/${f.id('listing')}`, { grant: f.yes('grant'), note: f.text('note') }); return f.yes('grant') ? 'Appeal granted.' : 'Appeal denied.'; },
  deleteMyData: async (api, f) => { f.must('confirm', CONFIRM); const { deleted } = await api('DELETE', '/v1/me/data', { confirm: true }); return `Done. ${deleted} ${deleted === 1 ? 'listing was' : 'listings were'} withdrawn and blanked.`; },

  application: async (api, f) => { await api('POST', `/v1/admin/partners/${f.id('partner')}/application`, { approve: f.yes('approve'), note: f.text('note') }); return f.yes('approve') ? 'Community approved.' : 'Application rejected.'; },
  suspend: async (api, f) => { f.must('confirm', CONFIRM); await api('POST', `/v1/admin/partners/${f.id('partner')}/suspend`, { confirm: true, reason: f.text('reason') }); return 'Community suspended.'; },
  reinstate: async (api, f) => { await api('POST', `/v1/admin/partners/${f.id('partner')}/reinstate`); return 'Community reinstated.'; },
  tier: async (api, f) => { await api('PUT', `/v1/admin/partners/${f.id('partner')}/tier`, { tier: f.id('tier') }); return 'Partnership tier saved.'; },
  retry: async api => { const { queued } = await api('POST', '/v1/admin/failures/retry'); return queued ? `Trying ${queued} again now.` : 'Nothing is waiting to be retried.'; },
  announce: async (api, f) => { await api('POST', '/v1/admin/announcements', { title: f.text('title'), body: f.text('body') }); return 'Announcement published.'; },
  announceRemove: async (api, f) => { await api('DELETE', `/v1/admin/announcements/${f.id('announcement')}`); return 'Announcement removed.'; },
  networkSettings: async (api, f) => {
    const numbers = Object.fromEntries(pages.LIMIT_FIELDS.map(([k]) => [k, f.number(k)]));
    const review = f.text('review_channel_id');
    await api('PATCH', '/v1/admin/settings', { ...numbers, moderation_mode: f.id('moderation_mode'), removal_mode: f.id('removal_mode'), image_check: f.id('image_check') === 'on', contact_images: f.id('contact_images') === 'on', review_channel_id: review || null,
      allowed_link_hosts: f.text('allowed_link_hosts').toLowerCase().split(/[\s,]+/).filter(Boolean) });
    return 'Network settings saved.';
  },
  category: async (api, f) => {
    await api('PUT', `/v1/admin/categories/${f.id('slug')}`, { name: f.text('name'), ttlDays: f.number('ttl'), enabled: f.on('enabled'), required: ['price', 'portfolio'].filter(k => f.on(`need-${k}`)), aliases: f.text('aliases').toLowerCase().split(',').map(s => s.trim()).filter(Boolean) });
    return 'Category saved.';
  },
  policy: async (api, f) => { f.must('confirm', CONFIRM); const { version } = await api('POST', '/v1/admin/policy', { confirm: true, body: f.text('body') }); return `Version ${version} is published.`; },
  role: async (api, f) => { f.must('confirm', CONFIRM); await api('PUT', `/v1/admin/users/${f.user('user')}/role`, { confirm: true, role: f.id('role') }); return 'Role saved.'; },
  restrict: async (api, f) => { f.must('confirm', CONFIRM); await api('POST', `/v1/admin/users/${f.user('user')}/restriction`, { confirm: true, reason: f.text('reason'), days: f.text('days') ? f.number('days') : null }); return 'Restriction added.'; },
  unrestrict: async (api, f) => { await api('DELETE', `/v1/admin/users/${f.user('user')}/restriction`); return 'Restriction lifted.'; },
};
export const ACTION_NAMES = Object.keys(ACTIONS);

async function submit(ctx, request, session) {
  const data = await request.formData().catch(() => null);
  if (!session || !data || !fromOwnSite(request, ctx.config.siteUrl) || data.get('csrf') !== session.csrf_token) return new Response('Forbidden', { status: 403, headers: web.SECURITY_HEADERS });
  const back = PATH.test(data.get('return') ?? '') ? data.get('return') : BASE;
  const done = (to, ok, text) => redirect(to, [cookie(FLASH, encodeURIComponent(JSON.stringify({ ok, text: text.slice(0, 600) })), 60)]);
  const name = String(data.get('action') ?? '');
  if (!Object.hasOwn(ACTIONS, name)) return done(back, false, 'That action doesn’t exist.');
  try {
    const result = await ACTIONS[name](connect(ctx, session), new Form(data), session);
    return typeof result === 'string' ? done(back, true, result) : done(result.to, true, result.text);
  } catch (e) {
    if (e instanceof UserError || (e instanceof NetworkError && e.safe)) return done(back, false, pages.plain(e.message));
    if (e instanceof NetworkError) return done(back, false, 'The network didn’t confirm that change. Check the page before trying again.');
    throw e;
  }
}

export const isVideo = path => path === VIDEO;
/** The tutorial video. Safari only plays a video it can load in parts, so a part is cut out here if the static files answer with the whole file. */
export async function video(request, assets) {
  const res = await assets.fetch(request);
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (res.status !== 200 || request.method !== 'GET') return res;
  const headers = new Headers(res.headers);
  headers.set('accept-ranges', 'bytes');
  if (!range || !(range[1] || range[2])) return new Response(res.body, { status: 200, headers });
  const all = await res.arrayBuffer(); const size = all.byteLength;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
  headers.set('content-range', `bytes ${start}-${end}/${size}`);
  headers.set('content-length', String(end - start + 1));
  return new Response(all.slice(start, end + 1), { status: 206, headers });
}
