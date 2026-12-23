/** HTML for /cross-posting. Everything shown comes from the network API; nothing is estimated. No inline styles or scripts, to match the site's security policy. */
import { avatarUrl, esc } from './web.mjs';
import { GUIDES } from './network-docs.mjs';
import { isDraft, policyHtml, policyTitle } from './network-policy.mjs';

const BASE = '/cross-posting', DAY = 86400000;
export const VIOLATIONS = {
  scam: 'Scam or fraudulent offer', impersonation: 'Impersonation or fake credentials', stolen: 'Stolen assets, portfolio or listing', malware: 'Malware or malicious download',
  phishing: 'Phishing link', misleading: 'Misleading price or description', engagement: 'Fake engagement', gambling: 'Gambling', spam: 'Spam', hate: 'Slurs or hate', threat: 'Threats', sexual: 'Sexual content', harassment: 'Harassment', off_topic: 'Not related to Roblox development', other: 'Other rule violation',
};
export const LIMIT_FIELDS = [
  ['submissions_per_user_per_day', 'Listings per person, per day', 1, 500], ['submissions_per_partner_per_hour', 'Listings per community, per hour', 1, 10000], ['reports_per_user_per_day', 'Reports per person, per day', 1, 500], ['reports_to_hide', 'Different people who must report a listing to hide it until staff look (0 is off)', 0, 50],
  ['contacts_per_user_per_day', 'Contact conversations a person can start, per day', 1, 500], ['contact_idle_days', 'Days without a message before a conversation closes', 1, 30],
  ['contact_blocks_before_timeout', 'Stopped messages in a day before someone is paused from Contact', 1, 50], ['contact_timeout_hours', 'Hours that pause lasts', 1, 720],
  ['api_requests_per_minute', 'Dashboard requests per person, per minute', 10, 10000], ['retention_days', 'Days before closed listings are blanked', 1, 730], ['audit_retention_days', 'Days to keep the audit log', 30, 3650],
];
const STATUS = {
  pending: ['Pending', 'warn'], approved: ['Approved', 'ok'], active: ['Active', 'ok'], rejected: ['Rejected', 'bad'], removed: ['Removed', 'bad'], suspended: ['Suspended', 'bad'], withdrawn: ['Withdrawn', ''], expired: ['Expired', ''], disconnected: ['Disconnected', ''],
  ok: ['Healthy', 'ok'], degraded: ['Has problems', 'warn'], unreachable: ['Unreachable', 'bad'], open: ['Open', 'warn'], upheld: ['Upheld', 'ok'], dismissed: ['Dismissed', ''], granted: ['Granted', 'ok'], denied: ['Denied', 'bad'], cancelled: ['Cancelled', ''],
  published: ['Live', 'ok'], failed: ['Failed', 'bad'], removed_locally: ['Removed by that server', ''], marked_unavailable: ['Marked unavailable', ''],
};
const HOLD = { consent: 'Waiting for the creator to agree', moderation: 'Waiting for DevLounge', partner: 'Waiting for its community', incomplete: 'Missing details' };
const REASON = { withdrawn: 'Withdrawn', consent_declined: 'The creator chose not to share it', original_deleted: 'The original post was deleted', community_disconnected: 'Its community left the network', data_deletion: 'The creator deleted their data', no_answer: 'The creator didn’t answer', not_reviewed: 'Nobody reviewed it in time' };
const DIRECTION = { source: 'Reads listings', destination: 'Posts network listings', both: 'Reads and posts' };
const TIERS = { standard: 'Standard', premier: 'Premier', home: 'Home' };
const ACTION = { 'hold:consent': 'Asked the creator to agree', 'hold:moderation': 'Sent for review', 'hold:partner': 'Sent to its community', 'hold:incomplete': 'Asked for more details' };
const ACTOR = { automatic: 'Automatic check', network: 'DevLounge staff', partner: 'Community reviewer', creator: 'Creator', system: 'System' };

// ---- small pieces ----
const num = v => Number(v ?? 0).toLocaleString('en-GB');
const words = s => { const t = String(s ?? '').replace(/[._]/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
const pill = key => { const [label, tone] = STATUS[key] ?? [words(key), '']; return `<span class="n-pill${tone ? ` is-${tone}` : ''}">${esc(label)}</span>`; };
const tag = (label, tone = '') => `<span class="n-pill${tone ? ` is-${tone}` : ''}">${esc(label)}</span>`;
const when = (ms, time = true) => ms ? `<time datetime="${new Date(ms).toISOString()}">${new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(time && { hour: '2-digit', minute: '2-digit' }), timeZone: 'UTC' })}${time ? ' UTC' : ''}</time>` : 'Not yet';
/** The API's messages also serve the Discord bot, so they can name slash commands. Leave those out here. */
export const plain = s => String(s).replace(/ with \/network\b(?: \w+)?/g, '');
const icon = (guildId, hash, name) => /^(a_)?[a-f0-9]{8,}$/.test(hash ?? '') && /^\d{5,25}$/.test(guildId ?? '')
  ? `<img class="n-icon" src="https://cdn.discordapp.com/icons/${guildId}/${hash}.png?size=64" width="36" height="36" alt="">`
  : `<span class="n-icon" aria-hidden="true">${esc([...String(name ?? '?')][0].toUpperCase())}</span>`;
const empty = (title, text, action = '') => `<div class="n-empty"><h3>${esc(title)}</h3><p>${esc(text)}</p>${action}</div>`;
export const notice = (title, text) => empty(title, text, `<p><a class="n-btn" href="${BASE}">Back to Cross-posting</a></p>`);
const link = (path, label, cls = '') => `<a${cls ? ` class="${cls}"` : ''} href="${BASE}${path}">${label}</a>`;
const panel = (title, body, { side = '', flush = false, id = '' } = {}) => `<section class="n-panel${flush ? ' is-flush' : ''}"${id ? ` id="${id}"` : ''}><header><h2>${esc(title)}</h2>${side}</header>${body}</section>`;
const facts = rows => `<dl class="n-facts">${rows.filter(Boolean).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const table = (heads, rows) => `<div class="n-scroll" tabindex="0"><table><thead><tr>${heads.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const stat = (label, value, note = '') => `<div class="n-stat"><dt>${esc(label)}</dt><dd>${typeof value === 'number' ? num(value) : esc(value)}</dd>${note ? `<small>${esc(note)}</small>` : ''}</div>`;
const stats = items => `<dl class="n-stats">${items.join('')}</dl>`;
const tabs = (items, label) => `<nav class="n-tabs" aria-label="${esc(label)}">${items.map(([path, text, on, count]) => `<a href="${BASE}${path}"${on ? ' aria-current="page"' : ''}>${esc(text)}${count ? ` <b>${num(count)}</b>` : ''}</a>`).join('')}</nav>`;
const options = (list, chosen) => list.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(chosen ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('');
const select = (name, label, list, chosen, attrs = '') => `<label>${esc(label)}<select name="${name}"${attrs}>${options(list, chosen)}</select></label>`;
const input = (name, label, { type = 'text', value = '', hint = '', attrs = '' } = {}) => `<label>${esc(label)}<input type="${type}" name="${name}" value="${esc(value)}" ${attrs}>${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
const area = (name, label, { value = '', hint = '', attrs = '' } = {}) => `<label>${esc(label)}<textarea name="${name}" ${attrs}>${esc(value)}</textarea>${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
const check = (name, label, on = false, hint = '', attrs = '') => `<label class="n-check"><input type="checkbox" name="${name}"${on ? ' checked' : ''} ${attrs}><span>${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span></label>`;
const button = (label, cls = '') => `<button class="n-btn${cls ? ` ${cls}` : ''}">${esc(label)}</button>`;
const form = (n, action, hidden, inner, cls = 'n-form') => `<form class="${cls}" method="post" action="${BASE}/do"><input type="hidden" name="action" value="${action}"><input type="hidden" name="csrf" value="${esc(n.session.csrf_token)}"><input type="hidden" name="return" value="${esc(n.here)}">${Object.entries(hidden).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}${inner}</form>`;
const quick = (n, action, hidden, label, cls = 'is-quiet') => form(n, action, hidden, button(label, cls), 'n-inline');
/** Anything hard to undo opens first, says what will happen, and needs a tick. */
const confirm = (n, action, hidden, label, warning, extra = '', cls = 'is-danger') => `<details class="n-confirm"><summary class="n-btn ${cls}">${esc(label)}</summary><div><p>${esc(warning)}</p>${form(n, action, hidden, `${extra}${check('confirm', 'I understand', false, '', 'required')}${button(label, cls)}`)}</div></details>`;
const pager = (n, page, size, total) => {
  const last = Math.max(1, Math.ceil(total / size));
  if (last < 2) return '';
  const to = p => { const q = new URLSearchParams(n.url.search); q.set('page', p); return `${BASE}${n.sub}?${esc(q.toString())}`; };
  return `<nav class="n-pager" aria-label="Pages">${page > 1 ? `<a href="${to(page - 1)}">Previous</a>` : '<span></span>'}<span>Page ${num(page)} of ${num(last)}</span>${page < last ? `<a href="${to(page + 1)}">Next</a>` : '<span></span>'}</nav>`;
};
const isStaff = n => !!n.me && n.me.networkRole !== 'none', isAdmin = n => n.me?.networkRole === 'admin';
const managed = n => n.me.partners.filter(p => p.access === 'manage');
const sharing = p => p.status !== 'active' ? pill(p.status) : p.paused_at ? tag('Paused', 'warn') : p.test_mode ? tag('Test mode', 'blue') : tag('Live', 'ok');
const reasonText = r => REASON[r] ?? r;

// ---- charts: one series, one colour, a readable table underneath ----
function daily(title, rows, days, now, unit) {
  const counts = new Map(rows.map(r => [r.day, r.n]));
  const list = Array.from({ length: days }, (_, i) => { const day = new Date(now - (days - 1 - i) * DAY).toISOString().slice(0, 10); return { day, n: counts.get(day) ?? 0 }; });
  const total = list.reduce((a, r) => a + r.n, 0), max = Math.max(...list.map(r => r.n));
  if (!total) return panel(title, `<p class="n-dim">Nothing in the last ${days} days.</p>`);
  const W = 720, H = 150, step = W / days, bar = Math.max(1.5, Math.min(24, step - 2));
  const nice = d => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const marks = list.map((r, i) => { const h = r.n / max * (H - 8); return `<g><title>${nice(r.day)}: ${num(r.n)} ${esc(unit)}</title><rect class="hit" x="${(i * step).toFixed(2)}" y="0" width="${step.toFixed(2)}" height="${H}"/>${r.n ? `<rect class="mark" x="${(i * step + (step - bar) / 2).toFixed(2)}" y="${(H - h).toFixed(2)}" width="${bar.toFixed(2)}" height="${h.toFixed(2)}" rx="${Math.min(2, bar / 3)}"/>` : ''}</g>`; }).join('');
  return panel(title, `<figure class="n-chart"><p class="n-peak">Busiest day: ${num(max)}</p><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}: ${num(total)} in ${days} days" preserveAspectRatio="none">${marks}<line x1="0" x2="${W}" y1="${H}" y2="${H}"/></svg>
    <figcaption><span>${nice(list[0].day)}</span><span>${nice(list.at(-1).day)}</span></figcaption></figure>
    <details class="n-more"><summary>Show as a table</summary>${table(['Day', words(unit)], list.filter(r => r.n).reverse().map(r => [nice(r.day), num(r.n)]))}</details>`, { side: `<span class="n-dim">${num(total)} in ${days} days</span>` });
}
function bars(title, rows) {
  const max = Math.max(1, ...rows.map(r => r.n));
  return panel(title, rows.length ? `<ul class="n-bars">${rows.map(r => `<li><span>${esc(r.label)}</span><svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect class="mark" width="${(r.n / max * 100).toFixed(1)}" height="6"/></svg><b>${num(r.n)}</b></li>`).join('')}</ul>` : '<p class="n-dim">Nothing yet.</p>');
}

// ---- frame ----
export function layout(n, view) {
  const at = p => (p ? n.sub === p || n.sub.startsWith(`${p}/`) : n.sub === '' || n.sub === '/apply') ? ' aria-current="page"' : '';
  const item = ([path, label]) => `<a href="${BASE}${path}"${at(path)}>${label}</a>`;
  const main = n.me ? [['', 'Overview'], ['/communities', 'Communities'], ['/listings', 'Listings'], ...(managed(n).length || isAdmin(n) ? [['/rules', 'Distribution rules']] : []), ...(isStaff(n) || n.me.partners.length ? [['/moderation', 'Moderation'], ['/analytics', 'Analytics']] : [])] : [['', 'Introduction']];
  const admin = !isStaff(n) ? [] : [['/admin/applications', 'Applications'], ['/admin/delivery', 'Delivery problems'], ['/admin/announcements', 'Announcements'], ['/admin/settings', 'Network settings'], ...(isAdmin(n) ? [['/admin/people', 'People'], ['/admin/audit', 'Audit log']] : [])];
  const links = `${main.map(item).join('')}<a href="${BASE}/docs"${at('/docs')}>Documentation</a><a href="${BASE}/policy"${at('/policy')}>Marketplace Policy</a>${admin.length ? `<h2>Run the network</h2>${admin.map(item).join('')}` : ''}`;
  const who = n.session ? `<div class="n-who"><img src="${avatarUrl(n.session.discord_id, n.session.avatar)}" width="30" height="30" alt=""><span>${esc(n.session.username)}<small>${isAdmin(n) ? 'Network admin' : isStaff(n) ? 'Network moderator' : 'Signed in'}</small></span></div>` : '';
  return `<div class="net"><aside><a class="n-brand" href="${BASE}">DevLounge <b>Network</b></a><nav class="n-side" aria-label="Cross-posting">${links}</nav>${who}</aside>
    <div class="n-work">${n.flash?.text ? `<p class="n-flash${n.flash.ok ? '' : ' is-bad'}" role="${n.flash.ok ? 'status' : 'alert'}">${esc(n.flash.text)}</p>` : ''}
    ${view.bare ? '' : `<header class="n-head"><div><h1>${esc(view.title)}</h1>${view.sub ? `<p>${esc(view.sub)}</p>` : ''}</div>${view.actions ? `<div class="n-actions">${view.actions}</div>` : ''}</header>`}${view.body}</div></div>`;
}
const news = list => list?.length ? panel('Announcements', `<ul class="n-news">${list.map(a => `<li><h3>${esc(a.title)}</h3><p class="n-pre">${esc(a.body)}</p><small>${when(a.created_at, false)}</small></li>`).join('')}</ul>`) : '';

// ---- signed out ----
export function landing(n) {
  const p = n.publicInfo;
  const join = n.configured ? `<a class="n-btn" href="${n.session ? `${BASE}/apply` : `/signup?return=${BASE}/apply`}">Connect a community</a>${n.session ? '' : `<a class="n-btn is-quiet" href="/signup?return=${BASE}">Sign in</a>`}` : '';
  return { title: 'DevLounge Network', bare: true, body: `
    <section class="n-intro"><h1>Post once. Reach every community in the network.</h1>
      <p>DevLounge Network shares marketplace listings between Roblox development servers. A listing posted in one server appears in the others that choose to receive it, with the creator’s name and a link back to the original.</p>
      <div class="n-actions">${join}${link('/docs', 'Read the guides', 'n-btn is-quiet')}</div>
      <p class="n-dim">The rules for listings and partner servers are in the ${link('/policy', 'Marketplace Policy')}${isDraft ? ', which is still a draft' : ''}.</p>
      ${p?.communities ? `<p class="n-dim">${num(p.communities)} ${p.communities === 1 ? 'community is' : 'communities are'} live now.</p>` : ''}
      ${n.configured ? '' : '<p class="n-flash is-plain">The dashboard isn’t connected yet, so joining isn’t open. You can read how it works in the guides.</p>'}</section>
    ${news(p?.announcements)}
    <section class="n-route" aria-label="How a listing travels"><h2>How a listing travels</h2><ol>
      <li><b>Someone posts</b><p>In a marketplace channel their server has connected.</p></li><li><b>They agree to share it</b><p>Nothing leaves the server until the person who wrote it says yes.</p></li>
      <li><b>It is checked</b><p>Against one Marketplace Standard. Anything doubtful waits for a person.</p></li><li><b>It appears elsewhere</b><p>Edits, removals and expiry carry over to every copy.</p></li></ol></section>
    <div class="n-two">${panel('You decide what is shared', '<ul class="n-ticks"><li>Send, receive, or both</li><li>Choose the categories</li><li>Allow or block single communities</li><li>Approve listings yourself if you prefer</li><li>Pause or leave whenever you like</li></ul>')}
      ${panel('Safe to try', '<ul class="n-ticks"><li>New communities start in test mode, where nothing is shared</li><li>The bot never asks for Administrator</li><li>Only listings are saved, never ordinary messages</li><li>Creators can withdraw a listing or delete their data</li></ul>')}</div>` };
}
export const policy = () => ({ title: policyTitle, body: policyHtml });
export const guide = (n, doc) => ({ title: doc.title, sub: doc.summary, body: `<div class="n-doc"><nav class="n-guides" aria-label="Guides">${GUIDES.map(g => `<a href="${BASE}/docs/${g.slug}"${g === doc ? ' aria-current="page"' : ''}>${esc(g.title)}</a>`).join('')}</nav>
  <article class="n-prose">${doc.body}${doc.slug === 'marketplace-rules' ? n.publicInfo ? `<h2>The full Standard</h2><p class="n-dim">Version ${num(n.publicInfo.policy.version)}</p><div class="n-policy">${esc(n.publicInfo.policy.body)}</div>` : '<p class="n-dim">The full Standard appears here once the dashboard is connected.</p>' : ''}</article></div>` });

// ---- overview ----
const historyRow = m => [when(m.created_at), link(`/listings/${esc(m.listing_id)}`, esc(m.title)), esc(ACTION[m.action] ?? words(m.action)), pill(m.to_status), `${esc(ACTOR[m.actor_type] ?? m.actor_type)}${m.actor_id ? `<small>${esc(m.actor_id)}</small>` : ''}`, esc(VIOLATIONS[m.violation] ?? reasonText(m.reason) ?? '')];
const HISTORY = ['When', 'Listing', 'Action', 'Result', 'By', 'Reason'];
const eventList = events => events.length ? `<ul class="n-events">${events.map(e => `<li class="is-${esc(e.severity)}"><span><b>${esc(words(e.severity))}</b> ${esc(e.message)}${e.partner ? ` <em>${esc(e.partner)}</em>` : ''}</span><small>${when(e.created_at)}</small></li>`).join('')}</ul>` : '<p class="n-dim">Nothing recorded.</p>';

export async function home(n) {
  const [open, mine] = await Promise.all([n.api('GET', '/public'), n.api('GET', '/v1/me/listings?pageSize=5')]);
  const own = n.me.partners.length ? panel('Your communities', `<ul class="n-rows">${n.me.partners.map(p => `<li>${icon(p.guild_id, p.icon, p.name)}<span><b>${p.access === 'manage' ? link(`/communities/${p.id}`, esc(p.name)) : esc(p.name)}</b><small>${p.access === 'manage' ? 'You manage this' : 'You review listings here'}</small></span>${sharing(p)}</li>`).join('')}</ul>`) : '';
  const listings = mine.total ? panel('Your listings', listingRows(mine.items), { side: link('/listings?scope=mine', 'See all') }) : '';
  if (!isStaff(n)) {
    const start = n.me.partners.length ? '' : empty('Connect your community', 'Invite the bot, agree to the Marketplace Standard, and choose what to share. New communities start in test mode.', link('/apply', 'Start', 'n-btn'));
    return { title: 'Overview', actions: n.me.partners.length ? link('/apply', 'Connect another community', 'n-btn is-quiet') : '', body: `${news(open.announcements)}${start}${own}${listings}` };
  }
  const [o, queue] = await Promise.all([n.api('GET', '/v1/admin/overview?days=30'), n.api('GET', '/v1/listings?hold=moderation&pageSize=1')]);
  const L = o.listingsByStatus, todo = [[queue.total, 'listing', 'to review', '/moderation'], [o.openReports, 'report', 'open', '/moderation?tab=reports'], [o.openAppeals, 'appeal', 'open', '/moderation?tab=appeals'], [o.communities.pending ?? 0, 'application', 'waiting', '/admin/applications'], [o.copiesFailing, 'copy', 'not delivered', '/admin/delivery', 'copies']].filter(x => x[0]);
  const all = Object.values(L).reduce((a, b) => a + b, 0), connected = (o.communities.active ?? 0) + (o.communities.suspended ?? 0);
  return { title: 'Overview', body: `
    ${todo.length ? `<ul class="n-todo">${todo.map(([c, one, rest, path, many]) => `<li>${link(path, `<b>${num(c)}</b> ${c === 1 ? one : many ?? `${one}s`} ${rest}`)}</li>`).join('')}</ul>` : '<p class="n-flash is-plain">Nothing needs a decision right now.</p>'}
    ${stats([stat('Connected communities', connected, o.communities.suspended ? `${o.communities.suspended} suspended` : ''), stat('Active partners', o.communities.active ?? 0), stat('Listings', all, `${num(L.approved)} approved now`), stat('Listings distributed', o.everDistributed, `${num(o.copiesLive)} copies live now`)])}
    ${daily('Copies delivered', o.publishedPerDay, 30, n.now, 'copies')}
    <div class="n-two">${panel('Moderation', facts([['Pending', num(L.pending)], ['Rejected', num(L.rejected)], ['Suspended', num(L.suspended)], ['Removed', num(L.removed)], ['Open reports', num(o.openReports)]]), { side: link('/moderation', 'Open') })}
      ${panel('Integration health', facts([['Healthy', num(o.integrations.ok)], ['Has problems', num(o.integrations.degraded)], ['Unreachable', num(o.integrations.unreachable)], ['Copies not delivered', num(o.copiesFailing)], ['Waiting in the queue', num(o.jobs.queued)]]), { side: link('/admin/delivery', 'Open') })}</div>
    ${panel('Recent activity', o.recentActivity.length ? table(HISTORY, o.recentActivity.map(historyRow)) : '<p class="n-dim">Nothing yet.</p>', { flush: o.recentActivity.length > 0, side: link('/listings', 'All listings') })}
    ${panel('Recent errors and events', eventList(o.recentEvents))}${own}${listings}${news(open.announcements)}` };
}

// ---- joining ----
export async function apply(n) {
  const [open, servers] = await Promise.all([n.api('GET', '/public'), n.api('GET', '/v1/joinable')]);
  return { title: 'Connect a community', sub: 'DevLounge reviews each application. Nothing is shared until you are approved and you turn test mode off yourself.', body: `
    ${panel('1. Invite the bot', `<p>Add it to the server you want to connect. You need Manage Server there. It asks for seven permissions and never for Administrator.</p><p><a class="n-btn" href="${esc(open.inviteUrl)}" target="_blank" rel="noopener noreferrer">Invite the bot</a> ${link('/apply', 'I’ve added it, refresh', 'n-btn is-quiet')}</p>`)}
    ${form(n, 'apply', { policy: open.policy.version }, `
      ${panel('2. Choose the server', `${servers.length ? `<fieldset class="n-pick"><legend>Servers you own with the bot</legend>${servers.map((s, i) => `<label class="n-check"><input type="radio" name="guild" value="${esc(s.id)}"${i ? '' : ' checked'}><span class="n-server">${icon(s.id, s.icon, s.name)}${esc(s.name)}</span></label>`).join('')}</fieldset>` : '<p class="n-dim">No server you own has the bot yet.</p>'}
        ${input('otherGuild', servers.length ? 'Or enter a server ID' : 'Server ID', { hint: 'For servers you manage but don’t own. In Discord, turn on Developer Mode, right-click the server and choose Copy Server ID.', attrs: `inputmode="numeric" pattern="\\d{15,21}" maxlength="21"${servers.length ? '' : ' required'}` })}`)}
      ${panel('3. Read the Marketplace Standard', `<div class="n-policy" tabindex="0">${esc(open.policy.body)}</div><p class="n-dim">This is the short version. The ${link('/policy', 'Marketplace Policy')} says more${isDraft ? '. It is still a draft' : ''}.</p>${check('agree', 'I agree to this for my community', false, `Version ${open.policy.version}`, 'required')}`)}
      ${panel('4. Tell us about your community', `${area('message', 'What is it about, and how active is its marketplace? (optional)', { attrs: 'maxlength="1000" rows="4"' })}${button('Send application')}`)}`, 'n-stack')}` };
}

// ---- communities ----
export async function communities(n) {
  const staff = isStaff(n), list = staff ? await n.api('GET', '/v1/partners') : n.me.partners;
  const may = p => isAdmin(n) || n.me.partners.some(x => x.id === p.id && x.access === 'manage');
  return { title: 'Communities', sub: staff ? 'Every community that has joined or applied.' : 'Communities you manage or review for.', actions: link('/apply', 'Connect a community', 'n-btn'), body: list.length ? `<section class="n-panel is-flush">${table(['Community', 'Partnership', 'Sharing', 'Connection', ...(staff ? ['Receives', 'Sends', 'Tier', 'Joined'] : [])], list.map(p => [
    `<span class="n-server">${icon(p.guild_id, p.icon, p.name)}<span>${may(p) ? link(`/communities/${p.id}`, esc(p.name)) : esc(p.name)}<small>${esc(p.guild_id)}</small></span></span>`, pill(p.status), sharing(p), pill(p.integration_status),
    ...(staff ? [p.inbound ? 'On' : 'Off', p.outbound ? 'On' : 'Off', esc(TIERS[p.tier] ?? p.tier), when(p.connected_at, false)] : [])]))}</section>` : empty('No communities yet', staff ? 'Applications appear here as soon as someone sends one.' : 'Connect a server you manage to get started.', link('/apply', 'Connect a community', 'n-btn')) };
}

export async function community(n, id) {
  const at = `/v1/partners/${id}`;
  const [d, activity, st, cats] = await Promise.all([n.api('GET', at), n.api('GET', `${at}/activity`), n.api('GET', `${at}/stats`), n.api('GET', '/v1/categories')]);
  const p = d.partner, hidden = { partner: p.id }, open = ['pending', 'active'].includes(p.status);
  const found = open ? await n.api('GET', `${at}/channel-options`).catch(e => { if (e.status === 503) return null; throw e; }) : [];
  const catName = slug => cats.find(c => c.slug === slug)?.name ?? slug;
  const review = found?.find(c => c.id === p.review_channel_id), missing = d.missing.map(plain);
  const steps = open && p.test_mode ? panel(missing.length ? 'Before you go live' : 'Ready to go live', `
    ${missing.length ? `<ul class="n-todo-list">${missing.map(m => `<li>${esc(m.charAt(0).toUpperCase() + m.slice(1))}</li>`).join('')}</ul><p class="n-dim">Channels are on this page. Sending, receiving and categories are under ${link(`/rules?community=${p.id}`, 'Distribution rules')}.</p>`
      : `<p>Test mode is on. Post a listing in a connected channel to see the checks run. Nothing is shared until you go live.</p>${confirm(n, 'goLive', hidden, 'Go live', 'New listings will be shared with other communities, and theirs will appear in your channels, following your distribution rules.', '', '')}`}`) : '';
  const channels = panel('Marketplace channels', `
    ${d.channels.length ? table(['Channel', 'Use', 'Category', ''], d.channels.map(c => [`#${esc(c.name)}<small>${c.kind === 'forum' ? 'Forum' : 'Text channel'}</small>`, DIRECTION[c.direction], c.category ? esc(catName(c.category)) : 'Any', quick(n, 'channelRemove', { ...hidden, channel: c.channel_id }, 'Disconnect')])) : '<p class="n-dim">No channels connected yet.</p>'}
    ${!found ? '<p class="n-dim">Discord isn’t answering, so channels can’t be listed right now.</p>' : found.length ? form(n, 'channelAdd', hidden, `${select('channel', 'Channel', found.map(c => [c.id, `#${c.name}${c.kind === 'forum' ? ' (forum)' : ''}${c.missing.both.length ? ` (needs ${c.missing.both.join(', ')})` : ''}`]))}${select('direction', 'Use it to', [['source', 'Read listings from it'], ['destination', 'Post network listings in it'], ['both', 'Both']])}${select('category', 'Category', [['', 'Any'], ...cats.filter(c => c.enabled).map(c => [c.slug, c.name])])}${button('Connect channel')}`, 'n-form is-row') : '<p class="n-dim">The bot can’t see any text or forum channels in this server.</p>'}`);
  const threads = !found ? '' : panel('Contact threads', `<p class="n-dim">When someone presses Contact on a listing, a private thread opens in this channel. Members need to be able to see it. Without one, threads open in your marketplace text channels, and people get DMs where that isn’t possible.</p>
    ${form(n, 'contactChannel', hidden, `${select('channel', 'Contact channel', [['', 'Marketplace channels'], ...found.filter(c => c.kind === 'text').map(c => [c.id, `#${c.name}${c.missing.contact?.length ? ` (needs ${c.missing.contact.join(', ')})` : ''}`])], p.contact_channel_id)}${button('Save', 'is-quiet')}`, 'n-form is-row')}`);
  const reading = (found ?? []).filter(c => c.kind === 'text' && d.channels.some(x => x.channel_id === c.id && x.direction !== 'destination'));
  const gaps = reading.filter(c => c.missing.cards?.length);
  const cards = !open ? '' : panel('Listing cards', `<p class="n-dim">For servers without their own posting system. When a member types a listing in a text channel you read from, the bot posts it as a neat card with a Contact button and deletes the original. Members can also use <code>/listing</code> to fill in a form. Other messages are left alone.</p>
    ${p.listing_cards && found && !reading.length ? '<p>Cards only work in text channels. Connect one to read listings from.</p>' : ''}
    ${p.listing_cards && gaps.length ? `<p>The bot is missing permissions: ${gaps.map(c => `#${esc(c.name)} (${esc(c.missing.cards.join(', '))})`).join(', ')}. Without Manage Messages, members’ posts stay and get a Contact button instead.${/^https:\/\/discord\.com\//.test(d.cardsUrl ?? '') ? ` <a href="${esc(d.cardsUrl)}" target="_blank" rel="noopener noreferrer">Add the permissions</a>` : ''}</p>` : ''}
    ${p.listing_cards && p.test_mode ? '<p>Cards start once you go live. In test mode, nobody’s message is deleted.</p>' : ''}
    ${quick(n, 'listingCards', { ...hidden, on: p.listing_cards ? 'no' : 'yes' }, p.listing_cards ? 'Turn off listing cards' : 'Turn on listing cards')}`);
  const reviewers = panel('Approvals', `<p class="n-dim">Used when you choose to approve listings yourself.</p>
    ${found?.length ? form(n, 'reviewChannel', hidden, `${select('channel', 'Private review channel', [['', 'None'], ...found.filter(c => c.kind === 'text').map(c => [c.id, `#${c.name}`])], p.review_channel_id)}${button('Save', 'is-quiet')}`, 'n-form is-row') : p.review_channel_id ? `<p>Review channel: ${review ? `#${esc(review.name)}` : esc(p.review_channel_id)}</p>` : ''}
    ${d.moderators.length ? `<ul class="n-rows">${d.moderators.map(m => `<li><span><b>${esc(m.user_id)}</b><small>Can approve listings</small></span>${quick(n, 'reviewerRemove', { ...hidden, user: m.user_id }, 'Remove')}</li>`).join('')}</ul>` : ''}
    ${form(n, 'reviewerAdd', hidden, `${input('user', 'Add a reviewer by Discord ID', { attrs: 'required inputmode="numeric" pattern="\\d{15,21}" maxlength="21"', hint: 'They must be a member of your server.' })}${button('Add', 'is-quiet')}`, 'n-form is-row')}`);
  const enabled = d.categories.filter(c => c.inbound || c.outbound);
  const staffTools = !isAdmin(n) ? '' : panel('Network admin', `${form(n, 'tier', hidden, `${select('tier', 'Partnership tier', Object.entries(TIERS), p.tier)}${button('Save', 'is-quiet')}`, 'n-form is-row')}
    ${p.status === 'suspended' ? quick(n, 'reinstate', hidden, 'Reinstate community') : open ? confirm(n, 'suspend', hidden, 'Suspend community', 'Its copies are taken down everywhere and it stops sending and receiving until you reinstate it.', input('reason', 'Reason (saved in the audit log)', { attrs: 'required minlength="3" maxlength="500"' })) : ''}`);
  return { title: p.name, sub: p.status_reason ? `${words(p.status)}: ${p.status_reason}` : '', actions: `${sharing(p)}${p.status === 'active' ? p.paused_at ? quick(n, 'resume', hidden, 'Resume sharing', '') : quick(n, 'pause', hidden, 'Pause sharing') : ''}`, body: `
    ${tabs([[`/communities/${p.id}`, 'Setup', true], [`/rules?community=${p.id}`, 'Distribution rules', false], [`/listings?scope=${p.id}`, 'Listings', false], [`/moderation?community=${p.id}`, 'Approvals', false]], 'Community')}
    ${steps}${stats([stat('Listings sent', Object.values(st.sentByStatus).reduce((a, b) => a + b, 0), `${num(st.sentByStatus.approved)} approved now`), stat('Copies delivered elsewhere', st.copiesSent), stat('Copies received', st.copiesReceived), stat('Live in your server', st.copiesLiveHere)])}
    ${open ? `${channels}${threads}${cards}${reviewers}` : ''}
    ${panel('Details', facts([['Partnership', pill(p.status)], ['Connection', pill(p.integration_status)], ['Receives listings', p.inbound ? 'On' : 'Off'], ['Sends listings', p.outbound ? 'On' : 'Off'], ['Categories', enabled.length ? enabled.map(c => `${esc(catName(c.category))} (${c.inbound && c.outbound ? 'both ways' : c.inbound ? 'receives' : 'sends'})`).join(', ') : 'None yet'],
      ['Approval', [p.inbound_approval && 'incoming', p.outbound_approval && 'outgoing'].filter(Boolean).join(' and ') || 'Not needed'], ['Tier', esc(TIERS[p.tier] ?? p.tier)], ['Joined', when(p.connected_at)], ['Server ID', `<code>${esc(p.guild_id)}</code>`], ['Partner ID', `<code>${esc(p.id)}</code>`], ['Owner', `<code>${esc(p.owner_id)}</code>`]]))}
    ${panel('Recent activity', `${activity.failures.length ? `<h3>Not delivered to this server</h3>${table(['Listing', 'Problem', 'Since'], activity.failures.map(f => [esc(f.title), esc(f.last_error), when(f.updated_at)]))}<h3>Events</h3>` : ''}${eventList(activity.events.slice(0, 20))}`)}
    ${staffTools}
    ${open && !p.test_mode ? panel('Test mode', `<p>Turn this on to change your setup without sharing new listings.</p>${quick(n, 'testMode', hidden, 'Turn on test mode')}`) : ''}
    ${p.status === 'disconnected' ? '' : panel('Leave the network', confirm(n, 'disconnect', hidden, 'Disconnect', 'Everything this community sent is withdrawn, copies posted here are taken down, and connected channels and reviewers are removed.', check('purge', 'Also delete the listing data the network holds for this community', false, 'This can’t be undone.')))}` };
}

// ---- distribution rules ----
const chooser = (n, list, path, id) => list.length > 1 ? `<form class="n-form is-row" method="get" action="${BASE}${path}">${select('community', 'Community', list.map(p => [p.id, p.name]), id)}${button('Show', 'is-quiet')}</form>` : '';
export async function rules(n) {
  const list = isAdmin(n) ? (await n.api('GET', '/v1/partners')).filter(p => p.status !== 'disconnected') : managed(n);
  const id = n.url.searchParams.get('community') ?? managed(n)[0]?.id ?? list[0]?.id;
  if (!id) return { title: 'Distribution rules', body: empty('No community to set up', 'Rules belong to a community you manage.', link('/apply', 'Connect a community', 'n-btn')) };
  if (!/^[A-Za-z0-9-]{1,40}$/.test(id)) return { title: 'Distribution rules', body: notice('Nothing here', 'That community doesn’t exist.') };
  const [d, cats, others] = await Promise.all([n.api('GET', `/v1/partners/${id}`), n.api('GET', '/v1/categories'), n.api('GET', '/v1/directory')]);
  const p = d.partner, hidden = { partner: p.id }, name = x => others.find(o => o.id === x)?.name ?? x, choices = others.filter(o => o.id !== p.id);
  const has = (slug, k) => !!d.categories.find(c => c.category === slug)?.[k];
  return { title: 'Distribution rules', sub: `What ${p.name} sends and receives.`, actions: sharing(p), body: `
    ${chooser(n, list, '/rules', p.id)}
    ${panel('Sharing', form(n, 'sharing', hidden, `
      ${check('inbound', 'Receive listings', p.inbound, 'Listings from other communities can appear in your channels.')}${check('outbound', 'Send listings', p.outbound, 'Listings posted in your channels can be shared, once their creator agrees.')}
      ${check('network_wide', 'Send to every eligible community', p.network_wide, 'Off: only communities you allow below.')}
      ${check('inbound_approval', 'Approve incoming listings first', p.inbound_approval, 'Off: they appear automatically.')}${check('outbound_approval', 'Approve outgoing listings first', p.outbound_approval, 'Off: they go out automatically. Approvals need a review channel, which you set on the community’s page.')}${button('Save sharing')}`))}
    ${panel('Categories', form(n, 'categories', hidden, `${table(['Category', 'Receive', 'Send'], cats.filter(c => c.enabled).map(c => [esc(c.name), ...[['in', 'inbound', 'Receive'], ['out', 'outbound', 'Send']].map(([k, key, verb]) => `<input type="checkbox" name="${k}-${esc(c.slug)}" aria-label="${verb} ${esc(c.name)}"${has(c.slug, key) ? ' checked' : ''}>`)]))}${button('Save categories')}`))}
    ${panel('Rules for single communities', `<p class="n-dim">A block always wins. Allowing one matters when “Send to every eligible community” is off.</p>
      ${d.rules.length ? table(['Community', 'Direction', 'Rule', ''], d.rules.map(r => [esc(name(r.other_id)), r.direction === 'inbound' ? 'Listings from them' : 'Listings to them', r.mode === 'allow' ? tag('Allowed', 'ok') : tag('Blocked', 'bad'), quick(n, 'rule', { ...hidden, other: r.other_id, direction: r.direction, mode: 'clear' }, 'Remove')])) : ''}
      ${choices.length ? form(n, 'rule', hidden, `${select('other', 'Community', choices.map(o => [o.id, o.name]))}${select('direction', 'Direction', [['outbound', 'Listings to them'], ['inbound', 'Listings from them']])}${select('mode', 'Rule', [['allow', 'Allow'], ['block', 'Block']])}${button('Add rule')}`, 'n-form is-row') : '<p class="n-dim">No other active communities yet.</p>'}`)}
    ${panel('Your own marketplace rules', form(n, 'localRules', hidden, `${area('rules', 'Extra rules for your server', { value: p.local_rules, hint: 'They add to the Marketplace Standard and can’t weaken it.', attrs: 'maxlength="2000" rows="5"' })}${button('Save rules', 'is-quiet')}`))}` };
}

// ---- listings ----
const listingRows = items => `<ul class="n-rows">${items.map(l => `<li><span><b>${link(`/listings/${esc(l.id)}`, esc(l.title))}</b><small>${esc(l.id)} · ${l.hold ? HOLD[l.hold] : `${num(l.published)} of ${num(l.destinations)} copies live`}</small></span>${pill(l.status)}</li>`).join('')}</ul>`;
const SIZE = 20, STATUSES = ['pending', 'approved', 'rejected', 'suspended', 'removed', 'withdrawn', 'expired'];
export async function listings(n) {
  const q = n.url.searchParams, scopes = [...(isStaff(n) ? [['all', 'Whole network']] : []), ...n.me.partners.map(p => [p.id, p.name]), ['mine', 'My own listings']];
  const asked = q.get('scope') ?? scopes[0][0], scope = scopes.some(s => s[0] === asked) || isStaff(n) ? asked : 'mine';
  const cats = await n.api('GET', '/v1/categories');
  const page = Math.min(10000, Math.max(1, parseInt(q.get('page'), 10) || 1)), sort = ['newest', 'oldest', 'updated', 'title'].includes(q.get('sort')) ? q.get('sort') : 'newest';
  const f = { search: (q.get('search') ?? '').slice(0, 100), category: cats.some(c => c.slug === q.get('category')) ? q.get('category') : '', status: STATUSES.includes(q.get('status')) ? q.get('status') : '' };
  const query = new URLSearchParams({ page, pageSize: SIZE, sort, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), ...(!['all', 'mine'].includes(scope) && { partnerId: scope }) });
  const { total, items } = await n.api('GET', `${scope === 'mine' ? '/v1/me/listings' : '/v1/listings'}?${query}`);
  const filtered = f.search || f.category || f.status, name = slug => cats.find(c => c.slug === slug)?.name ?? slug;
  return { title: 'Listings', sub: scope === 'mine' ? 'Listings you posted that the network knows about.' : '', body: `
    <form class="n-filters" method="get" action="${BASE}/listings">${scopes.length > 1 ? select('scope', 'Show', scopes, scope) : ''}${input('search', 'Search', { type: 'search', value: f.search, attrs: 'maxlength="100"' })}${select('category', 'Category', [['', 'All'], ...cats.map(c => [c.slug, c.name])], f.category)}${select('status', 'Status', [['', 'All'], ...STATUSES.map(s => [s, STATUS[s][0]])], f.status)}${select('sort', 'Sort', [['newest', 'Newest'], ['oldest', 'Oldest'], ['updated', 'Recently changed'], ['title', 'Title']], sort)}${button('Apply')}</form>
    <p class="n-dim">${num(total)} ${total === 1 ? 'listing' : 'listings'}</p>
    ${items.length ? `<section class="n-panel is-flush">${table(['Listing', 'Category', 'Creator', 'From', 'Submitted', 'Status', 'Copies live', 'Expires'], items.map(l => [
      `${link(`/listings/${esc(l.id)}`, esc(l.title))}<small class="n-clip">${esc(l.description)}</small><small><code>${esc(l.id)}</code>${l.is_test ? ' Test' : ''}</small>`, esc(name(l.category)), esc(l.creator_name), esc(l.origin_name), when(l.submitted_at, false), `${pill(l.status)}${l.hold ? `<small>${HOLD[l.hold]}</small>` : ''}`, `${num(l.published)} of ${num(l.destinations)}`, l.expires_at ? when(l.expires_at, false) : 'Not set']))}</section>${pager(n, page, SIZE, total)}`
      : empty(filtered ? 'No matches' : 'No listings yet', filtered ? 'Try fewer filters.' : 'Listings appear here after they are posted in a connected channel.')}
    ${scope === 'mine' ? panel('Your data', confirm(n, 'deleteMyData', {}, 'Delete my data', 'All your listings are withdrawn, every copy is taken down, and their text and your ID are removed from the network. This can’t be undone.')) : ''}` };
}

const safeUrl = u => /^https:\/\/[^\s"'<>]+$/.test(u ?? '');
export async function listing(n, id) {
  const [{ listing: l, destinations, history }, cats] = await Promise.all([n.api('GET', `/v1/listings/${id}`), n.api('GET', '/v1/categories')]);
  const hidden = { listing: l.id }, staff = isStaff(n), mine = l.creator_id === n.session.discord_id, open = ['pending', 'approved', 'suspended'].includes(l.status);
  const origin = `https://discord.com/channels/${l.origin_guild_id}/${l.origin_thread_id ?? l.origin_channel_id}/${l.origin_message_id}`;
  const why = `${select('violation', 'Rule broken', [['', 'Choose one'], ...Object.entries(VIOLATIONS)])}${input('reason', 'Reason shown to the creator', { attrs: 'maxlength="500"', hint: 'Give a rule, a reason, or both.' })}`;
  const act = (decision, label, warning) => confirm(n, 'decide', { ...hidden, decision }, label, warning, why);
  const waiting = ['consent', 'incomplete'].includes(l.hold);
  const decisions = !staff ? '' : [
    (l.status === 'pending' && !waiting) || l.status === 'rejected' ? quick(n, 'decide', { ...hidden, decision: 'approve' }, 'Approve', '') : '', ['suspended', 'removed'].includes(l.status) ? quick(n, 'decide', { ...hidden, decision: 'reinstate' }, 'Reinstate', '') : '',
    ['pending', 'approved'].includes(l.status) ? act('reject', 'Reject', 'The listing is turned down and any copies are taken down. The creator is told why.') : '', l.status === 'approved' ? act('suspend', 'Suspend', 'Copies are taken down until you reinstate it.') : '', open ? act('remove', 'Remove', 'The listing and every copy are taken down for breaking the rules.') : ''].join('');
  const expiry = l.expires_at ? new Date(l.expires_at).toISOString().slice(0, 10) : '';
  return { title: l.title, actions: `${pill(l.status)}${l.is_test ? tag('Test', 'blue') : ''}`, body: `
    ${l.hold || (l.status_reason && l.status !== 'approved') ? `<p class="n-flash is-plain">${esc(l.hold ? HOLD[l.hold] : reasonText(l.status_reason))}${l.hold && l.status_reason ? `: ${esc(reasonText(l.status_reason))}` : ''}</p>` : ''}
    ${staff && l.screenReasons?.length ? `<p class="n-flash is-bad">Flagged by the automatic check: ${esc(l.screenReasons.join('; '))}</p>` : ''}
    <div class="n-two is-wide">${panel('Original listing', `<p class="n-pre">${esc(l.description) || '<span class="n-dim">The content has been deleted.</span>'}</p>
      ${facts([l.price && ['Price', esc(l.price)], l.contact && ['Contact', esc(l.contact)], l.portfolio && ['Portfolio', safeUrl(l.portfolio) ? `<a href="${esc(l.portfolio)}" target="_blank" rel="noopener noreferrer nofollow ugc">${esc(l.portfolio)}</a>` : esc(l.portfolio)], l.media.length && ['Images', l.media.filter(safeUrl).map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer nofollow ugc">Image ${i + 1}</a>`).join(', ')]])}`, { side: l.scrubbed_at ? '' : `<a href="${esc(origin)}" target="_blank" rel="noopener noreferrer">Open in Discord</a>` })}
    ${panel('Details', facts([['Network ID', `<code>${esc(l.id)}</code>`], ['Creator', esc(l.creator_name)], ['Category', esc(cats.find(c => c.slug === l.category)?.name ?? l.category)], ['Submitted', when(l.submitted_at)], ['Approved', when(l.approved_at)], ['Expires', l.expires_at ? when(l.expires_at) : 'Not set'], ['Last changed', when(l.updated_at)]]))}</div>
    ${panel('Where it was sent', destinations.length ? table(['Community', 'Status', 'Approval', 'Published', ...(staff ? ['Problem'] : [])], destinations.map(d => [esc(d.partner), pill(d.status), { not_required: 'Not needed', awaiting: 'Waiting for that community', approved: 'Approved there', rejected: 'Declined there', ineligible: 'No longer eligible' }[d.approval] ?? esc(d.approval), when(d.published_at), ...(staff ? [esc(d.last_error ?? '')] : [])])) : '<p class="n-dim">No copies have been sent.</p>')}
    ${decisions ? panel('Decide', `<div class="n-buttons">${decisions}</div>`) : ''}
    ${staff && open ? panel('Correct the details', `<p class="n-dim">The creator’s own words are never edited.</p>${form(n, 'metadata', hidden, `${select('category', 'Category', cats.filter(c => c.enabled || c.slug === l.category).map(c => [c.slug, c.name]), l.category)}${input('expires', 'Expires', { type: 'date', value: expiry })}${button('Save', 'is-quiet')}`, 'n-form is-row')}`) : ''}
    ${mine && ['rejected', 'removed', 'suspended'].includes(l.status) ? panel('Ask for another look', form(n, 'appeal', hidden, `${area('body', 'Why should this change?', { attrs: 'required minlength="10" maxlength="1500" rows="4"' })}${button('Send appeal')}`)) : ''}
    ${open ? panel('Withdraw', confirm(n, 'withdraw', hidden, 'Withdraw listing', 'Every copy is taken down. A post you typed yourself stays where it is, and a card made by the bot goes too.')) : ''}
    ${!mine && l.status === 'approved' && !l.is_test ? panel('Report', form(n, 'report', hidden, `${select('violation', 'What is wrong?', Object.entries(VIOLATIONS))}${area('detail', 'Anything that helps (optional)', { attrs: 'maxlength="1000" rows="3"' })}${button('Send report', 'is-quiet')}`)) : ''}
    ${panel('History', table(['When', 'Action', 'Result', 'By', 'Reason'], history.map(h => [when(h.created_at), esc(ACTION[h.action] ?? words(h.action)), pill(h.to_status), esc(ACTOR[h.actor_type] ?? h.actor_type), esc(VIOLATIONS[h.violation] ?? reasonText(h.reason) ?? '')])), { flush: true })}` };
}

// ---- moderation ----
const card = (title, meta, text, actions) => `<li class="n-card"><header><h3>${title}</h3><small>${meta}</small></header>${text ? `<p class="n-pre">${text}</p>` : ''}<div class="n-buttons">${actions}</div></li>`;
const cards = items => `<ul class="n-cards">${items.join('')}</ul>`;
const partnerQueue = async (n, id) => {
  const [incoming, outgoing] = await Promise.all([n.api('GET', `/v1/partners/${id}/incoming`), n.api('GET', `/v1/partners/${id}/outgoing`)]);
  const meta = l => `${esc(l.creator_name)} · ${esc(words(l.category))}${l.price ? ` · ${esc(l.price)}` : ''}`;
  return `<h2>Leaving your server</h2>${outgoing.length ? cards(outgoing.map(l => card(link(`/listings/${esc(l.listing_id)}`, esc(l.title)), meta(l), esc(l.description), quick(n, 'decide', { listing: l.listing_id, decision: 'approve' }, 'Approve', '') + confirm(n, 'decide', { listing: l.listing_id, decision: 'reject' }, 'Decline', 'It stays in your server but isn’t shared.', input('reason', 'Reason shown to the creator (optional)', { attrs: 'maxlength="500"' }))))) : '<p class="n-dim">Nothing is waiting.</p>'}
    <h2>Arriving in your server</h2>${incoming.length ? cards(incoming.map(l => card(esc(l.title), meta(l), esc(l.description), quick(n, 'incoming', { destination: l.id, approve: 'yes' }, 'Approve', '') + quick(n, 'incoming', { destination: l.id, approve: 'no' }, 'Decline')))) : '<p class="n-dim">Nothing is waiting.</p>'}`;
};
export async function moderation(n) {
  const q = n.url.searchParams, asked = q.get('community');
  if (!isStaff(n) || asked) {
    const list = n.me.partners, id = /^[A-Za-z0-9-]{1,40}$/.test(asked ?? '') ? asked : list[0]?.id;
    if (!id) return { title: 'Moderation', body: empty('Nothing to review', 'Approvals appear here for communities you manage or review for.') };
    return { title: 'Moderation', sub: 'Listings waiting for your community’s approval.', body: `${chooser(n, list, '/moderation', id)}${await partnerQueue(n, id)}` };
  }
  const list = { pending: 'hold=moderation', flagged: 'flagged=1', rejected: 'status=rejected', suspended: 'status=suspended', removed: 'status=removed' };
  const tab = [...Object.keys(list), 'reports', 'appeals', 'history', 'reasons'].includes(q.get('tab')) ? q.get('tab') : 'pending', page = Math.min(10000, Math.max(1, parseInt(q.get('page'), 10) || 1));
  const [o, waiting] = await Promise.all([n.api('GET', '/v1/admin/overview?days=30'), n.api('GET', '/v1/listings?hold=moderation&pageSize=1')]);
  const bar = tabs([['pending', 'Pending', waiting.total], ['flagged', 'Flagged'], ['reports', 'Reported', o.openReports], ['appeals', 'Appeals', o.openAppeals], ['rejected', 'Rejected'], ['suspended', 'Suspended'], ['removed', 'Removed'], ['history', 'History'], ['reasons', 'Reasons']].map(([k, label, c]) => [`/moderation?tab=${k}`, label, k === tab, c]), 'Moderation');
  let body;
  if (list[tab]) {
    const { total, items } = await n.api('GET', `/v1/listings?${list[tab]}&sort=${tab === 'pending' ? 'oldest' : 'updated'}&page=${page}&pageSize=${SIZE}`);
    body = items.length ? cards(items.map(l => card(link(`/listings/${esc(l.id)}`, esc(l.title)), `${esc(l.creator_name)} in ${esc(l.origin_name)} · ${when(l.submitted_at)}`, `${esc(l.description.slice(0, 280))}${l.description.length > 280 ? '…' : ''}`,
      `${l.screenReasons?.length ? `<p class="n-flag">Flagged: ${esc(l.screenReasons.join('; '))}</p>` : ''}${l.status_reason && l.status !== 'pending' ? `<p class="n-flag">${esc(reasonText(l.status_reason))}</p>` : ''}${l.hold === 'moderation' ? quick(n, 'decide', { listing: l.id, decision: 'approve' }, 'Approve', '') : ''}${link(`/listings/${esc(l.id)}`, 'Open', 'n-btn is-quiet')}`))) + pager(n, page, SIZE, total) : empty('Nothing here', { pending: 'No listing is waiting for a decision.', flagged: 'The automatic check hasn’t flagged anything that is still open.' }[tab] ?? `No ${tab} listings.`);
  } else if (tab === 'reports') {
    const rows = await n.api('GET', '/v1/admin/reports');
    body = rows.length ? cards(rows.map(r => card(link(`/listings/${esc(r.listing_id)}`, esc(r.title)), `${esc(VIOLATIONS[r.violation] ?? r.violation)} · reported by ${esc(r.reporter_id)} · ${when(r.created_at)}`, esc(r.detail), r.status === 'open' ? confirm(n, 'resolveReport', { report: r.id, uphold: 'yes' }, 'Uphold and remove', 'The listing and every copy are taken down. Other open reports on it are settled too.') + quick(n, 'resolveReport', { report: r.id, uphold: 'no' }, 'Dismiss') : pill(r.status)))) : empty('No reports', 'Nobody has reported a listing.');
  } else if (tab === 'appeals') {
    const rows = await n.api('GET', '/v1/admin/appeals');
    body = rows.length ? cards(rows.map(a => card(link(`/listings/${esc(a.listing_id)}`, esc(a.title)), `${words(a.listing_status)}: ${esc(reasonText(a.status_reason) ?? 'no reason given')} · ${when(a.created_at)}`, esc(a.body), a.status === 'open' ? form(n, 'resolveAppeal', { listing: a.listing_id }, `${input('note', 'Note (optional)', { attrs: 'maxlength="500"' })}<button class="n-btn" name="grant" value="yes">Grant</button><button class="n-btn is-quiet" name="grant" value="no">Deny</button>`, 'n-form is-row') : pill(a.status)))) : empty('No appeals', 'Nobody has asked for another look.');
  } else if (tab === 'history') {
    const rows = await n.api('GET', '/v1/admin/moderation');
    body = rows.length ? `<section class="n-panel is-flush">${table(HISTORY, rows.map(historyRow))}</section><p class="n-dim">The latest 100 decisions.</p>` : empty('No history yet', 'Decisions appear here as they are made.');
  } else body = panel('Violation reasons', `<p>One of these is recorded with each rejection or removal and shown to the creator.</p><ul class="n-ticks">${Object.values(VIOLATIONS).map(v => `<li>${esc(v)}</li>`).join('')}</ul>`);
  return { title: 'Moderation', body: bar + body };
}

// ---- analytics ----
export async function analytics(n) {
  const days = [7, 30, 90].includes(Number(n.url.searchParams.get('days'))) ? Number(n.url.searchParams.get('days')) : 30;
  const own = await Promise.all(managed(n).map(async p => {
    const s = await n.api('GET', `/v1/partners/${p.id}/stats`);
    return panel(p.name, stats([stat('Listings sent', Object.values(s.sentByStatus).reduce((a, b) => a + b, 0)), stat('Copies delivered elsewhere', s.copiesSent), stat('Copies received', s.copiesReceived), stat('Live in your server', s.copiesLiveHere)]));
  }));
  const honest = '<p class="n-dim">Discord doesn’t tell bots how many people see a message, so views and impressions aren’t shown.</p>';
  if (!isStaff(n)) return { title: 'Analytics', body: `${own.join('') || empty('No numbers yet', 'Numbers appear for communities you manage.')}${honest}` };
  const [o, cats] = await Promise.all([n.api('GET', `/v1/admin/overview?days=${days}`), n.api('GET', '/v1/categories')]), L = o.listingsByStatus;
  return { title: 'Analytics', body: `
    ${tabs([7, 30, 90].map(d => [`/analytics?days=${d}`, `${d} days`, d === days]), 'Period')}
    ${daily('Listings submitted', o.submittedPerDay, days, n.now, 'listings')}${daily('Copies delivered', o.publishedPerDay, days, n.now, 'copies')}${daily('Communities joined', o.joinedPerDay, days, n.now, 'communities')}
    <div class="n-two">${bars('Listings by category, all time', o.listingsByCategory.map(c => ({ label: cats.find(x => x.slug === c.key)?.name ?? c.key, n: c.n })))}${bars('Listings by status, now', STATUSES.filter(s => L[s]).map(s => ({ label: STATUS[s][0], n: L[s] })))}</div>
    <h2>All time</h2>${stats([stat('Submitted', Object.values(L).reduce((a, b) => a + b, 0)), stat('Ever approved', o.everApproved), stat('Listings distributed', o.everDistributed), stat('Copies delivered', o.copiesPublished), stat('Active communities', o.communities.active ?? 0)])}${honest}${own.length ? `<h2>Your communities</h2>${own.join('')}` : ''}` };
}

// ---- running the network ----
export async function applications(n) {
  const rows = await n.api('GET', '/v1/admin/applications');
  return { title: 'Applications', sub: isAdmin(n) ? '' : 'Only network admins can decide these.', body: rows.length ? cards(rows.map(a => card(isAdmin(n) ? link(`/communities/${a.partner_id}`, esc(a.name)) : esc(a.name), `Server ${esc(a.guild_id)} · applied by ${esc(a.applicant_id)} · ${when(a.created_at)} · Standard v${num(a.policy_version)}`, esc(a.message) || '<span class="n-dim">No message.</span>',
    a.status === 'pending' && isAdmin(n) ? form(n, 'application', { partner: a.partner_id }, `${input('note', 'Note (saved with the decision)', { attrs: 'maxlength="500"' })}<button class="n-btn" name="approve" value="yes">Approve</button><button class="n-btn is-quiet" name="approve" value="no">Reject</button>`, 'n-form is-row') : `${pill(a.status)}${a.review_note ? ` <span class="n-dim">${esc(a.review_note)}</span>` : ''}`))) : empty('No applications', 'New applications appear here.') };
}
export async function delivery(n) {
  const { copies, jobs } = await n.api('GET', '/v1/admin/failures');
  return { title: 'Delivery problems', sub: 'Copies Discord wouldn’t accept, change or delete. Most are retried automatically for about six hours.', actions: copies.some(c => c.status === 'failed') ? quick(n, 'retry', {}, 'Retry failed ones now', '') : '', body: `
    ${copies.length ? `<section class="n-panel is-flush">${table(['Listing', 'Community', 'Copy', 'Problem', 'Since'], copies.map(c => [link(`/listings/${esc(c.listing_id)}`, esc(c.title)), isAdmin(n) ? link(`/communities/${c.partner_id}`, esc(c.partner)) : esc(c.partner), pill(c.status), esc(c.last_error), when(c.updated_at)]))}</section>` : empty('Everything is delivered', 'No copy is waiting on a problem.')}
    ${jobs.length ? panel('Gave up after retrying', table(['Job', 'Attempts', 'Last problem', 'When'], jobs.map(j => [j.type === 'sync' ? 'Update a copy' : 'Send a message', num(j.attempts), esc(j.last_error ?? ''), when(j.updated_at)])), { flush: true }) : ''}` };
}
export async function announcements(n) {
  const { announcements: list } = await n.api('GET', '/public');
  return { title: 'Announcements', sub: 'Shown on the Cross-posting introduction and everyone’s overview. The latest five are shown.', body: `
    ${isAdmin(n) ? panel('New announcement', form(n, 'announce', {}, `${input('title', 'Title', { attrs: 'required minlength="3" maxlength="120"' })}${area('body', 'Message', { attrs: 'required minlength="3" maxlength="2000" rows="4"' })}${button('Publish')}`)) : ''}
    ${list.length ? cards(list.map(a => card(esc(a.title), when(a.created_at), esc(a.body), isAdmin(n) ? quick(n, 'announceRemove', { announcement: a.id }, 'Remove') : ''))) : empty('No announcements', 'Published announcements appear here.')}` };
}
export async function settings(n) {
  const [s, cats, policy] = await Promise.all([n.api('GET', '/v1/admin/settings'), n.api('GET', '/v1/categories'), n.api('GET', '/v1/policy')]);
  if (!isAdmin(n)) return { title: 'Network settings', sub: 'Only network admins can change these.', body: panel('Limits', facts([['Approval', s.moderation_mode === 'automatic' ? 'Automatic, flagged ones wait' : 'A person reviews everything'], ...LIMIT_FIELDS.map(([k, label]) => [label, num(s[k])])])) };
  const categoryForm = (c, fresh) => form(n, 'category', fresh ? {} : { slug: c.slug }, `${fresh ? input('slug', 'Short name', { attrs: 'required pattern="[a-z0-9-]{2,30}" maxlength="30"', hint: 'Lowercase letters, numbers and dashes. It can’t change later.' }) : ''}${input('name', 'Name', { value: c.name, attrs: 'required minlength="2" maxlength="40"' })}${input('ttl', 'Days until a listing expires', { type: 'number', value: c.ttlDays, attrs: 'required min="1" max="365"' })}${input('aliases', 'Other words people use, separated by commas', { value: c.aliases.join(', '), hint: 'Letters and spaces only. Also matched against forum tags.' })}${check('need-price', 'Price or budget required', c.required.includes('price'))}${check('need-portfolio', 'Portfolio required', c.required.includes('portfolio'))}${check('enabled', 'In use', c.enabled)}${button(fresh ? 'Add category' : 'Save category', fresh ? '' : 'is-quiet')}`);
  return { title: 'Network settings', sub: 'These apply to every community. Each change is recorded in the audit log.', body: `
    ${panel('Moderation and limits', form(n, 'networkSettings', {}, `${select('moderation_mode', 'Who approves listings', [['automatic', 'Automatic, flagged ones wait for a person'], ['review_all', 'A person reviews everything']], s.moderation_mode)}${select('removal_mode', 'Copies of closed listings', [['delete', 'Delete them'], ['mark_unavailable', 'Mark them as unavailable']], s.removal_mode)}${select('image_check', 'First listing with images from each person', [['off', 'Goes out by itself'], ['on', 'Waits for a person']], s.image_check ? 'on' : 'off')}${select('contact_images', 'Images in Contact conversations', [['on', 'Pass them on, hidden until opened'], ['off', 'Don’t pass any on']], s.contact_images === false ? 'off' : 'on')}
      <div class="n-fields">${LIMIT_FIELDS.map(([k, label, min, max]) => input(k, label, { type: 'number', value: s[k], attrs: `required min="${min}" max="${max}"` })).join('')}</div>
      ${input('review_channel_id', 'Staff review channel ID', { value: s.review_channel_id ?? '', attrs: 'inputmode="numeric" pattern="\\d{15,21}" maxlength="21"', hint: 'A private channel the bot can post in. Leave empty to review only here.' })}${area('allowed_link_hosts', 'Sites that may be linked', { value: s.allowed_link_hosts.join('\n'), attrs: 'rows="6"', hint: 'One per line. Links to other sites are taken out of copies.' })}${button('Save settings')}`))}
    ${panel('Categories', `${cats.map(c => `<details class="n-more"><summary>${esc(c.name)}${c.enabled ? '' : ' (off)'}</summary>${categoryForm(c)}</details>`).join('')}<details class="n-more"><summary>Add a category</summary>${categoryForm({ name: '', ttlDays: 30, aliases: [], required: [], enabled: true }, true)}</details>`)}
    ${panel('Marketplace Standard', `<p class="n-dim">Version ${num(policy.version)}. Publishing a new version asks every creator to agree again before their next listing is shared.</p>${form(n, 'policy', {}, `${area('body', 'Text', { value: policy.body, attrs: 'required minlength="100" maxlength="20000" rows="16"' })}${check('confirm', 'Publish this as the new version', false, '', 'required')}${button('Publish new version')}`)}`)}` };
}
export async function people(n) {
  const user = { attrs: 'required inputmode="numeric" pattern="\\d{15,21}" maxlength="21"' };
  if (!isAdmin(n)) return { title: 'People', body: notice('No access', 'Only network admins can open this.') };
  return { title: 'People', sub: 'Use Discord user IDs. Every change is recorded in the audit log.', body: `
    ${panel('Network role', form(n, 'role', {}, `${input('user', 'Discord user ID', user)}${select('role', 'Role', [['moderator', 'Moderator: reviews listings, reports and appeals'], ['admin', 'Admin: full control'], ['none', 'None: remove their role']])}${check('confirm', 'I know who this is', false, '', 'required')}${button('Save role')}`))}
    ${panel('Restrict someone', `<p class="n-dim">They can’t submit listings to the network while restricted.</p>${form(n, 'restrict', {}, `${input('user', 'Discord user ID', user)}${input('days', 'Days', { type: 'number', attrs: 'min="1" max="365"', hint: 'Empty means no end date.' })}${input('reason', 'Reason', { attrs: 'required minlength="3" maxlength="500"' })}${check('confirm', 'I understand', false, '', 'required')}${button('Restrict', 'is-danger')}`)}`)}
    ${panel('Lift a restriction', form(n, 'unrestrict', {}, `${input('user', 'Discord user ID', user)}${button('Lift restriction', 'is-quiet')}`))}` };
}
export async function auditLog(n) {
  const before = /^\d{1,15}$/.test(n.url.searchParams.get('before') ?? '') ? n.url.searchParams.get('before') : '';
  const rows = await n.api('GET', `/v1/admin/audit${before && Number(before) ? `?before=${before}` : ''}`);
  const detail = r => { const d = Object.entries(JSON.parse(r.detail)).filter(([, v]) => v !== '' && v !== null); return d.length ? `<span class="n-clip">${esc(d.map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', '))}</span>` : ''; };
  return { title: 'Audit log', sub: 'Entries can’t be edited.', body: rows.length ? `<section class="n-panel is-flush">${table(['When', 'Action', 'Who', 'Target', 'Detail'], rows.map(r => [when(r.created_at), esc(words(r.action)), r.actor_id ? `<code>${esc(r.actor_id)}</code>` : 'System', `${esc(words(r.target_type))}<small>${esc(r.target_id)}</small>`, detail(r)]))}</section>${rows.length === 100 ? `<nav class="n-pager" aria-label="Pages"><span></span><span></span><a href="${BASE}/admin/audit?before=${rows.at(-1).id}">Older</a></nav>` : ''}` : empty('Nothing older', 'You have reached the end.') };
}
