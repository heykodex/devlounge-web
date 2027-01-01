/**
 * Portfolios and matchmaking. A member writes a page and adds projects; each project is checked by Marketplace Staff before
 * anyone else sees it. Matchmaking compares what people do with what others look for, and both sides have to agree.
 */
import { currentSession } from './auth.mjs';
import { UserError, randomId } from './util.mjs';
import * as web from './web.mjs';
import { esc, mascot } from './web.mjs';
import { SKILLS, CATEGORY, LIMITS, categoryLabel, text, oneOf, cleanLink, images, newId, audit, userNotice, deliverDms, verifiedSkills, skillList } from './marketplace-data.mjs';
import { show, needLogin, go, post, notifyStaff, csrfField, pill, opt, empty, extLink, like, pager } from './marketplace.mjs';

const BASE = '/portfolios', PAGE = 12;
export const PROJECTS = { any: 'Any kind of project', paid: 'Paid work', share: 'Revenue share', fun: 'For fun or learning' };
export const MAX = { projects: 8, askPerDay: 10 };
const PF = /^PF-[A-HJ-NP-Z2-9]{8}$/;
const NAME = /^(?!(?:mine|matches|image|requests)$)[a-z0-9_.]{2,32}$/;
const list = json => JSON.parse(json || '[]');
/** Public: not hidden, with at least one project staff have approved. `p` is the portfolios table. */
const PUBLIC = "p.hidden_at IS NULL AND EXISTS (SELECT 1 FROM portfolio_projects x WHERE x.portfolio_id=p.id AND x.status='approved')";
const COVER = "(SELECT x.id FROM portfolio_projects x WHERE x.portfolio_id=p.id AND x.status='approved' ORDER BY x.created_at DESC, x.id LIMIT 1) cover";
const mineOf = (ctx, session) => (session ? ctx.db.one('SELECT * FROM portfolios WHERE user_discord_id=?', [session.discord_id]) : null);
const isPublic = async (ctx, id) => !!(await ctx.db.one(`SELECT 1 ok FROM portfolios p WHERE p.id=? AND ${PUBLIC}`, [id]));
const pills = (slugs, tone) => slugs.map(s => pill(categoryLabel(s), tone)).join('');
const page = (ctx, request, session, title, body, status) => show(ctx, request, session, title, body, status, 'Portfolios');

// --- Matching ----------------------------------------------------------------------------------------------------
/** How well someone fits me: null when they don't do anything I'm looking for. Reasons are shown, so a match is never a mystery. */
export function fit(me, them) {
  const have = list(them.skills_json).filter(s => list(me.wants_json).includes(s));
  if (!have.length) return null;
  const need = list(them.wants_json).filter(s => list(me.skills_json).includes(s));
  const clash = me.project !== them.project && me.project !== 'any' && them.project !== 'any';
  const verified = list(them.roles_json).length;
  const reasons = [`Does ${have.map(categoryLabel).join(' and ')}, which you’re looking for`];
  if (need.length) reasons.push(`Looking for ${need.map(categoryLabel).join(' and ')}, which you do`);
  if (me.project === them.project && me.project !== 'any') reasons.push(`Also wants: ${PROJECTS[me.project].toLowerCase()}`);
  if (verified) reasons.push('Has verified skill roles');
  return { score: Math.min(have.length, 2) * 3 + Math.min(need.length, 2) * 4 + (clash ? -3 : me.project === them.project ? 2 : 1) + (verified ? 1 : 0), both: need.length > 0, reasons };
}

// --- Browse ------------------------------------------------------------------------------------------------------
const card = (p, extra = '') => `<article class="mk-card">
  ${p.cover ? `<a class="mk-thumb" href="${BASE}/${p.id}" tabindex="-1" aria-hidden="true"><img src="${BASE}/image/${p.cover}" alt="" loading="lazy" width="480" height="270"></a>` : ''}
  <div class="mk-card-body"><p class="mk-tags">${pills(list(p.skills_json))}</p>
    <h3><a href="${BASE}/${p.id}">${esc(p.user_username)}</a></h3><p class="mk-snip">${esc(p.headline)}</p>${extra}</div></article>`;

async function browse(ctx, request, url, session) {
  const skill = CATEGORY[url.searchParams.get('skill')] ? url.searchParams.get('skill') : '', q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
  const n = Math.min(500, Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1));
  const where = [PUBLIC], args = [];
  if (skill) { where.push('p.skills_json LIKE ?'); args.push(`%"${skill}"%`); }
  if (q) { where.push("(p.user_username LIKE ? ESCAPE '\\' OR p.headline LIKE ? ESCAPE '\\' OR p.about LIKE ? ESCAPE '\\')"); args.push(like(q), like(q), like(q)); }
  const sql = where.join(' AND ');
  const [count, rows, own] = await Promise.all([
    ctx.db.one(`SELECT COUNT(*) n FROM portfolios p WHERE ${sql}`, args),
    ctx.db.all(`SELECT p.id, p.user_username, p.headline, p.skills_json, ${COVER} FROM portfolios p WHERE ${sql} ORDER BY p.updated_at DESC, p.id LIMIT ? OFFSET ?`, [...args, PAGE, (n - 1) * PAGE]),
    mineOf(ctx, session),
  ]);
  const total = Number(count.n), make = `<a class="mk-btn" href="${BASE}/mine">${own ? 'Edit my portfolio' : 'Make your portfolio'}</a>`;
  return page(ctx, request, session, 'Portfolios', `<header class="mk-hero">${mascot('stars')}<h1>Portfolios</h1><p>See what DevLounge developers have made, and find people to build with.</p>
      <p class="mk-actions">${make}<a class="mk-btn is-quiet" href="${BASE}/matches">Find a match</a></p></header>
    <form class="mk-filters" method="get" action="${BASE}"><label>Search<input type="search" name="q" value="${esc(q)}" maxlength="80" placeholder="Name or description"></label>
      <label>Skill<select name="skill"><option value="">All</option>${opt(SKILLS.map(s => [s.slug, s.label]), skill)}</select></label><button class="mk-btn" type="submit">Search</button></form>
    ${rows.length ? `<div class="mk-grid">${rows.map(r => card(r)).join('')}</div>${pager(url, n, total)}`
      : skill || q ? empty('Nobody matches', 'Try another skill or a different search.', `<p><a class="mk-btn is-quiet" href="${BASE}">Clear filters</a></p>`) : empty('No portfolios yet', 'Be the first to show your work.', `<p>${make}</p>`)}`);
}

// --- One portfolio -----------------------------------------------------------------------------------------------
/**
 * The portfolio at /portfolios/username, or null. A name is only saved when someone edits their portfolio, so after a rename two
 * people can have the same one. Then neither gets it, and both keep the address with their ID: a link never opens someone else's page.
 */
async function named(ctx, name) {
  const rows = NAME.test(name) ? await ctx.db.all('SELECT id FROM portfolios WHERE user_username=? LIMIT 2', [name]) : [];
  return rows.length === 1 ? rows[0].id : null;
}

async function view(ctx, request, session, id, short = false) {
  const p = PF.test(id) && await ctx.db.one('SELECT * FROM portfolios WHERE id=?', [id]);
  const own = p && session?.discord_id === p.user_discord_id;
  if (!p || (!own && !await isPublic(ctx, id))) return web.notFound(ctx);
  if (!short && await named(ctx, p.user_username) === id) return go(`${BASE}/${p.user_username}`);
  const [projects, me] = await Promise.all([
    ctx.db.all("SELECT id, title, about, url FROM portfolio_projects WHERE portfolio_id=? AND status='approved' ORDER BY created_at DESC, id", [id]), own ? null : mineOf(ctx, session)]);
  const asked = me && await ctx.db.one('SELECT status, from_id FROM portfolio_requests WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY status=\'accepted\' DESC LIMIT 1', [me.id, id, id, me.id]);
  const roles = list(p.roles_json), wants = list(p.wants_json);
  const connect = own ? `<p><a class="mk-btn is-quiet" href="${BASE}/mine">Edit my portfolio</a></p>`
    : !p.matching ? ''
    : asked?.status === 'accepted' ? `<p>You two are teaming up. Message <b>${esc(p.user_username)}</b> on Discord.</p>`
    : asked ? (asked.from_id === me.id ? '<p class="mk-fine">You asked to team up with them.</p>' : `<p><a class="mk-btn" href="${BASE}/matches">They want to team up with you</a></p>`)
    : session ? `<form method="post" action="${BASE}/${p.id}/ask">${csrfField(session)}<button class="mk-btn">Ask to team up</button></form>`
    : `<p><a class="mk-btn" href="/signup?return=${encodeURIComponent(`${BASE}/${p.id}`)}">Sign in to team up</a></p>`;
  return page(ctx, request, session, `${p.user_username}’s portfolio`, `<article class="mk-listing">
    <p class="mk-tags">${pills(list(p.skills_json), 'blue')}</p><h1>${esc(p.user_username)}</h1><p class="mk-by">${esc(p.headline)}</p>
    <div class="mk-cols"><div>
      <p class="mk-body">${esc(p.about)}</p>
      ${projects.length ? `<div class="pf-projects">${projects.map(x => `<section class="pf-project"><a href="${BASE}/image/${x.id}"><img src="${BASE}/image/${x.id}" alt="" loading="lazy"></a><div><h2>${esc(x.title)}</h2>${x.about ? `<p>${esc(x.about)}</p>` : ''}${x.url ? `<p>${extLink(x.url, 'Open project')} <small>${esc(new URL(x.url).hostname)}</small></p>` : ''}</div></section>`).join('')}</div>`
        : '<p class="mk-fine">No approved projects yet, so only you can see this page.</p>'}
    </div><aside class="mk-side"><dl class="mk-facts">
      ${roles.length ? `<div><dt>Verified skills</dt><dd>${roles.map(r => pill(r, 'blue')).join(' ')}</dd></div>` : ''}
      ${wants.length ? `<div><dt>Looking for</dt><dd>${pills(wants)}</dd></div>` : ''}
      <div><dt>Kind of project</dt><dd>${esc(PROJECTS[p.project])}</dd></div><div><dt>Discord</dt><dd>${esc(p.user_username)}</dd></div></dl>
      ${connect}
      ${session && !own ? `<details class="mk-report"><summary class="mk-btn is-quiet">Report</summary><form method="post" action="${BASE}/${p.id}/report">${csrfField(session)}<label>What’s wrong with it?<textarea name="reason" required minlength="${LIMITS.reason[0]}" maxlength="${LIMITS.reason[1]}"></textarea></label><button class="mk-btn is-danger">Send report</button></form></details>` : ''}
    </aside></div></article>`);
}

async function image(ctx, session, id) {
  const m = /^[a-f0-9]{32}$/.test(id) && await ctx.db.one('SELECT x.mime_type, x.data, x.status, p.hidden_at, p.user_discord_id FROM portfolio_projects x JOIN portfolios p ON p.id=x.portfolio_id WHERE x.id=?', [id]);
  const open = m && m.status === 'approved' && !m.hidden_at;
  if (!m || !(open || session?.discord_id === m.user_discord_id)) return web.notFound(ctx);
  return new Response(m.data, { headers: { 'content-type': m.mime_type, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': open ? 'public, max-age=600' : 'private, no-store' } });
}

// --- Editing -----------------------------------------------------------------------------------------------------
const checks = (name, chosen) => `<div class="pf-checks">${SKILLS.map(s => `<label class="mk-choice"><input type="checkbox" name="${name}" value="${s.slug}"${chosen.includes(s.slug) ? ' checked' : ''}><span>${esc(s.label)}</span></label>`).join('')}</div>`;
const STATUS = { queued: ['Waiting for staff', 'warn'], approved: ['Live', 'ok'], rejected: ['Not approved', 'bad'] };

function form(session, v) {
  return `<form class="mk-form" method="post" action="${BASE}/mine">${csrfField(session)}
    <label>Headline<input name="headline" required minlength="5" maxlength="100" value="${esc(v.headline)}" placeholder="Scripter who loves simulators"></label>
    <label>About you<textarea name="about" required minlength="20" maxlength="1500" rows="6">${esc(v.about)}</textarea><small>What you make, how long you’ve done it and how you like to work.</small></label>
    <fieldset><legend>What do you do?</legend>${checks('skills', v.skills)}</fieldset>
    <fieldset><legend>Who are you looking for?</legend>${checks('wants', v.wants)}<p class="mk-fine">We use this to find your matches. Leave it empty if you’re not looking.</p></fieldset>
    <label>Kind of project<select name="project">${opt(Object.entries(PROJECTS), v.project)}</select></label>
    <label class="mk-choice"><input type="checkbox" name="matching" value="1"${v.matching ? ' checked' : ''}><span>Let people find me in matchmaking</span></label>
    <button class="mk-btn" type="submit">Save</button></form>`;
}

async function mine(ctx, request, session, { error = '', keep = null } = {}) {
  if (!session) return needLogin(`${BASE}/mine`);
  const p = await mineOf(ctx, session);
  const v = keep ?? (p ? { ...p, skills: list(p.skills_json), wants: list(p.wants_json) } : { skills: [], wants: [], project: 'any', matching: 1 });
  const projects = p ? await ctx.db.all('SELECT id, title, status, reject_reason FROM portfolio_projects WHERE portfolio_id=? ORDER BY created_at DESC, id', [p.id]) : [];
  const live = projects.some(x => x.status === 'approved') && !p.hidden_at;
  const body = `<header class="mk-hero"><h1>My portfolio</h1><p>${!p ? 'Start with a few words about you. You add your projects next.' : p.hidden_at ? 'Staff have hidden your portfolio.' : live ? 'Your portfolio is live.' : 'Your portfolio goes live when staff approve your first project.'}</p>
      ${p ? `<p class="mk-actions"><a class="mk-btn is-quiet" href="${BASE}/${p.id}">See my page</a><a class="mk-btn is-quiet" href="${BASE}/matches">My matches</a></p>` : ''}</header>
    ${p?.hidden_at ? `<p class="mk-flash is-err">Reason: ${esc(p.hidden_reason)}. If you think that’s wrong, <a href="/tickets/new/market">open a ticket</a>.</p>` : ''}
    ${error ? `<p class="mk-flash is-err" role="alert">${esc(error)}</p>` : ''}
    ${p ? `<section><h2>Projects</h2>
      ${projects.length ? `<ul class="pf-list">${projects.map(x => `<li><img src="${BASE}/image/${x.id}" alt="" width="120" height="75" loading="lazy"><div><b>${esc(x.title)}</b>${pill(...STATUS[x.status])}${x.status === 'rejected' ? `<small class="mk-reason">Reason: ${esc(x.reject_reason)}</small>` : ''}</div>
        <form method="post" action="${BASE}/mine/projects/${x.id}/delete">${csrfField(session)}<button class="mk-btn is-quiet">Delete</button></form></li>`).join('')}</ul>` : '<p class="mk-fine">Nothing here yet. Add your best work first.</p>'}
      ${projects.length < MAX.projects ? `<details class="mk-report pf-add"${projects.length ? '' : ' open'}><summary class="mk-btn">Add a project</summary><form class="mk-form" method="post" action="${BASE}/mine/projects" enctype="multipart/form-data">${csrfField(session)}
        <label>Name<input name="title" required minlength="3" maxlength="80"></label>
        <label>What did you do on it? <small>Optional</small><textarea name="about" rows="3" maxlength="400"></textarea></label>
        <label>Picture<input type="file" name="image" accept="image/png,image/jpeg,image/webp,image/gif" required><small>PNG, JPEG, WebP or GIF, up to ${LIMITS.imageBytes / 1048576} MB.</small></label>
        <label>Link <small>Optional. The game, a video or a post, starting with https://</small><input type="url" name="url" maxlength="500" placeholder="https://"></label>
        <p class="mk-fine">Only add work you made. Staff check each project before anyone else sees it.</p>
        <button class="mk-btn" type="submit">Send for review</button></form></details>` : `<p class="mk-fine">You have ${MAX.projects} projects. Delete one to add another.</p>`}</section>` : ''}
    <section><h2>${p ? 'About you' : 'Make your portfolio'}</h2>${form(session, v)}</section>
    ${p ? `<section><details class="mk-report"><summary class="mk-btn is-quiet">Delete my portfolio</summary><form method="post" action="${BASE}/mine/delete">${csrfField(session)}<p>This deletes your page, your projects and your matches for good.</p><button class="mk-btn is-danger">Delete it</button></form></details></section>` : ''}`;
  return page(ctx, request, session, 'My portfolio', body, error ? 400 : 200);
}

async function save(ctx, request, session, f) {
  const pick = key => [...new Set(f.getAll(key).map(String))].filter(s => Object.hasOwn(CATEGORY, s));
  const skills = pick('skills'), wants = pick('wants'), matching = f.get('matching') ? 1 : 0;
  try {
    const headline = text(f, 'headline', 'The headline', [5, 100]), about = text(f, 'about', 'About you', [20, 1500]), project = oneOf(f, 'project', PROJECTS, 'kind of project');
    if (!skills.length) throw new UserError('Pick at least one thing you do.');
    const { member, tiers } = await verifiedSkills(ctx, session.discord_id);
    if (!member) throw new UserError('Join the DevLounge Discord server first.');
    const now = ctx.now(), before = await mineOf(ctx, session);
    // Hidden stays hidden: saving never touches those columns.
    await ctx.db.exec(`INSERT INTO portfolios (id, user_discord_id, user_username, headline, about, skills_json, wants_json, roles_json, project, matching, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT (user_discord_id) DO UPDATE SET user_username=excluded.user_username, headline=excluded.headline, about=excluded.about, skills_json=excluded.skills_json, wants_json=excluded.wants_json,
      roles_json=excluded.roles_json, project=excluded.project, matching=excluded.matching, updated_at=excluded.updated_at`,
      [newId('PF'), session.discord_id, session.username, headline, about, JSON.stringify(skills), JSON.stringify(wants), JSON.stringify(skillList(tiers)), project, matching, now, now]);
    return go(`${BASE}/mine`, before ? 'Saved.' : 'Saved. Now add your first project.');
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return mine(ctx, request, session, { error: e.message, keep: { headline: String(f.get('headline') ?? ''), about: String(f.get('about') ?? ''), skills, wants, project: f.get('project'), matching } });
  }
}

async function addProject(ctx, session, f) {
  const p = await mineOf(ctx, session);
  if (!p) throw new UserError('Fill in the part about you first.');
  if (p.hidden_at) throw new UserError('Staff have hidden your portfolio, so you can’t add projects.');
  const title = text(f, 'title', 'The name', [3, 80]), about = text(f, 'about', 'The description', [1, 400], { optional: true });
  const url = String(f.get('url') ?? '').trim() ? cleanLink(f.get('url')) : null, [pic] = await images(f, 'image', 1);
  if (!pic) throw new UserError('Add a picture of the project.');
  const now = ctx.now(), id = randomId();
  const made = await ctx.db.exec(`INSERT INTO portfolio_projects (id, portfolio_id, title, about, url, mime_type, size_bytes, data, created_at)
    SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM portfolio_projects WHERE portfolio_id=?)<?`, [id, p.id, title, about, url, pic.mime, pic.bytes.length, pic.bytes, now, p.id, MAX.projects]);
  if (Number(made.rowsAffected) !== 1) throw new UserError(`You can have up to ${MAX.projects} projects.`);
  await notifyStaff(ctx, p.id, 'portfolio.new', 'New portfolio project', `${session.username}: ${title}`, '/market/portfolios', id);
  return go(`${BASE}/mine`, 'Sent. Staff will check it soon.');
}

// --- Matchmaking -------------------------------------------------------------------------------------------------
async function matches(ctx, request, session) {
  if (!session) return needLogin(`${BASE}/matches`);
  const me = await mineOf(ctx, session), head = `<header class="mk-hero">${mascot('heart')}<h1>Find a match</h1><p>People who do what you’re looking for. You only connect if you both say yes.</p></header>`;
  const tell = (title, body, label) => page(ctx, request, session, 'Find a match', `${head}${empty(title, body, `<p><a class="mk-btn" href="${BASE}/mine">${label}</a></p>`)}`);
  if (!me) return tell('Make your portfolio first', 'It tells us what you do and who you’re looking for.', 'Make your portfolio');
  const [live, requests] = await Promise.all([isPublic(ctx, me.id),
    ctx.db.all(`SELECT r.id rid, r.from_id, r.status, p.id, p.user_username, p.headline, p.skills_json, ${COVER} FROM portfolio_requests r JOIN portfolios p ON p.id=CASE WHEN r.from_id=? THEN r.to_id ELSE r.from_id END
      WHERE (r.from_id=? OR r.to_id=?) AND p.hidden_at IS NULL ORDER BY r.created_at DESC LIMIT 100`, [me.id, me.id, me.id])]);
  const incoming = requests.filter(r => r.status === 'sent' && r.from_id !== me.id), team = requests.filter(r => r.status === 'accepted'), sent = requests.filter(r => r.status === 'sent' && r.from_id === me.id);
  const act = (r, what, label, quiet) => `<form method="post" action="${BASE}/requests/${r.rid}/${what}">${csrfField(session)}<button class="mk-btn${quiet ? ' is-quiet' : ''}">${label}</button></form>`;
  let found = '';
  if (!list(me.wants_json).length) found = empty('Who are you looking for?', 'Pick at least one skill in your portfolio and we’ll find people.', `<p><a class="mk-btn" href="${BASE}/mine">Edit my portfolio</a></p>`);
  else {
    const seen = new Set([me.id, ...requests.map(r => r.id)]), wants = list(me.wants_json);
    const rows = await ctx.db.all(`SELECT p.id, p.user_username, p.headline, p.skills_json, p.wants_json, p.roles_json, p.project, ${COVER} FROM portfolios p WHERE ${PUBLIC} AND p.matching=1 AND p.id!=? AND (${wants.map(() => 'p.skills_json LIKE ?').join(' OR ')}) ORDER BY p.updated_at DESC, p.id LIMIT 200`, [me.id, ...wants.map(w => `%"${w}"%`)]);
    const top = rows.filter(r => !seen.has(r.id)).map(r => ({ ...r, fit: fit(me, r) })).filter(r => r.fit).sort((a, b) => b.fit.score - a.fit.score).slice(0, 12);
    found = top.length ? `<div class="mk-grid">${top.map(r => card(r, `${r.fit.both ? `<p>${pill('You both fit', 'ok')}</p>` : ''}<ul class="pf-why">${r.fit.reasons.map(x => `<li>${esc(x)}</li>`).join('')}</ul>${live ? `<form method="post" action="${BASE}/${r.id}/ask">${csrfField(session)}<button class="mk-btn">Ask to team up</button></form>` : ''}`)).join('')}</div>`
      : empty('No new matches right now', 'New people join all the time, so check back later. You can also look for more skills.', `<p><a class="mk-btn is-quiet" href="${BASE}">Browse everyone</a></p>`);
  }
  const block = (title, rows, extra) => (rows.length ? `<section><h2>${title}</h2><div class="mk-grid">${rows.map(r => card(r, extra(r))).join('')}</div></section>` : '');
  return page(ctx, request, session, 'Find a match', `${head}
    ${live ? '' : `<p class="mk-flash">You can ask people once staff approve your first project. <a href="${BASE}/mine">My portfolio</a></p>`}
    ${block('They want to team up with you', incoming, r => `<div class="mk-actions">${act(r, 'accept', 'Accept')}${act(r, 'decline', 'No thanks', true)}</div>`)}
    ${block('Your team-ups', team, r => `<p>Message <b>${esc(r.user_username)}</b> on Discord.</p>`)}
    <section><h2>Your matches</h2>${found}</section>
    ${block('Waiting for an answer', sent, () => '')}`);
}

async function ask(ctx, session, id) {
  const me = await mineOf(ctx, session);
  if (!me) return go(`${BASE}/mine`, 'Make your portfolio first, so they can see who’s asking.', 'err');
  const them = PF.test(id) && await ctx.db.one(`SELECT p.* FROM portfolios p WHERE p.id=? AND ${PUBLIC}`, [id]);
  if (!them) return web.notFound(ctx);
  if (!await isPublic(ctx, me.id)) throw new UserError('You can ask people once staff approve your first project.');
  if (them.id === me.id) throw new UserError('That’s your own portfolio.');
  if (!them.matching) throw new UserError('They aren’t looking for people right now.');
  const now = ctx.now();
  const made = await ctx.db.exec(`INSERT OR IGNORE INTO portfolio_requests (from_id, to_id, created_at) SELECT ?,?,?
    WHERE NOT EXISTS (SELECT 1 FROM portfolio_requests WHERE from_id=? AND to_id=?) AND (SELECT COUNT(*) FROM portfolio_requests WHERE from_id=? AND created_at>?)<?`, [me.id, id, now, id, me.id, me.id, now - 86400, MAX.askPerDay]);
  if (Number(made.rowsAffected) !== 1) {
    const old = await ctx.db.one('SELECT 1 ok FROM portfolio_requests WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)', [me.id, id, id, me.id]);
    throw new UserError(old ? 'One of you already asked. Look at your matches.' : `You can ask ${MAX.askPerDay} people a day. Try again tomorrow.`);
  }
  await ctx.db.batch([userNotice(them.user_discord_id, me.id, 'match.ask', 'Someone wants to team up', `${me.user_username} saw your portfolio and wants to work with you. Say yes or no on your matches page.`, `${BASE}/matches`, them.id, now)]);
  await deliverDms(ctx, me.id).catch(() => {});
  return go(`${BASE}/matches`, `Sent. We’ll tell you if ${them.user_username} says yes.`);
}

async function answer(ctx, session, rid, yes) {
  const me = await mineOf(ctx, session), now = ctx.now();
  const r = me && await ctx.db.one(`SELECT r.id, p.id pid, p.user_discord_id, p.user_username FROM portfolio_requests r JOIN portfolios p ON p.id=r.from_id WHERE r.id=? AND r.to_id=? AND r.status='sent'`, [rid, me.id]);
  if (!r) throw new UserError('That request was already answered.');
  const done = await ctx.db.exec("UPDATE portfolio_requests SET status=?, answered_at=? WHERE id=? AND status='sent'", [yes ? 'accepted' : 'declined', now, r.id]);
  if (Number(done.rowsAffected) !== 1) throw new UserError('That request was already answered.');
  if (!yes) return go(`${BASE}/matches`, 'Okay, they won’t show up again. We don’t tell them you said no.');
  await ctx.db.batch([userNotice(r.user_discord_id, me.id, 'match.yes', 'You have a match', `${me.user_username} said yes to teaming up. Send them a message on Discord.`, `${BASE}/${me.id}`, r.pid, now)]);
  await deliverDms(ctx, me.id).catch(() => {});
  return go(`${BASE}/matches`, `You’re a match. Message ${r.user_username} on Discord.`);
}

async function report(ctx, session, id, f) {
  const p = PF.test(id) && await isPublic(ctx, id) && await ctx.db.one('SELECT user_discord_id FROM portfolios WHERE id=?', [id]);
  if (!p) return web.notFound(ctx);
  if (p.user_discord_id === session.discord_id) throw new UserError('You can’t report your own portfolio.');
  const reason = text(f, 'reason', 'The reason', LIMITS.reason), now = ctx.now();
  const made = await ctx.db.exec('INSERT OR IGNORE INTO portfolio_reports (portfolio_id, reporter_discord_id, reason, created_at) VALUES (?,?,?,?)', [id, session.discord_id, reason, now]);
  if (Number(made.rowsAffected) === 1) {
    await ctx.db.batch([audit(id, 'user', { id: session.discord_id, name: session.username }, 'portfolio.reported', null, now)]);
    await notifyStaff(ctx, id, 'portfolio.report', 'Portfolio reported', `${id} was reported.`, '/market/portfolios', session.discord_id);
  }
  return go(`${BASE}/${id}`, 'Thanks. Staff will look at this portfolio.');
}

// --- Entry -------------------------------------------------------------------------------------------------------
export async function handlePortfolios(ctx, request, url, path) {
  const session = await currentSession(ctx, request);
  let m;
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (path === BASE) return browse(ctx, request, url, session);
    if (path === `${BASE}/mine`) return mine(ctx, request, session);
    if (path === `${BASE}/matches`) return matches(ctx, request, session);
    if ((m = path.match(/^\/portfolios\/image\/([a-f0-9]{32})$/))) return image(ctx, session, m[1]);
    if ((m = path.match(/^\/portfolios\/(PF-[A-Z0-9]{8})$/))) return view(ctx, request, session, m[1]);
    if ((m = path.match(/^\/portfolios\/([\w.]+)$/))) return view(ctx, request, session, await named(ctx, m[1].toLowerCase()), true);
    return web.notFound(ctx);
  }
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const f = await post(ctx, request, session);
  if (f instanceof Response) return f;
  let back = `${BASE}/mine`;
  try {
    if (path === `${BASE}/mine`) return await save(ctx, request, session, f);
    if (path === `${BASE}/mine/projects`) return await addProject(ctx, session, f);
    if ((m = path.match(/^\/portfolios\/mine\/projects\/([a-f0-9]{32})\/delete$/))) {
      await ctx.db.exec('DELETE FROM portfolio_projects WHERE id=? AND portfolio_id=(SELECT id FROM portfolios WHERE user_discord_id=?)', [m[1], session.discord_id]);
      return go(back, 'Project deleted.');
    }
    if (path === `${BASE}/mine/delete`) {
      const p = await mineOf(ctx, session);
      if (p?.hidden_at) throw new UserError('Staff have hidden your portfolio. Open a ticket if you want it deleted.');
      if (p) await removePortfolio(ctx, p.id);
      return go(BASE, 'Your portfolio was deleted.');
    }
    back = `${BASE}/matches`;
    if ((m = path.match(/^\/portfolios\/requests\/(\d{1,12})\/(accept|decline)$/))) return await answer(ctx, session, Number(m[1]), m[2] === 'accept');
    if ((m = path.match(/^\/portfolios\/(PF-[A-Z0-9]{8})\/(ask|report)$/))) { back = `${BASE}/${m[1]}`; return m[2] === 'ask' ? await ask(ctx, session, m[1]) : await report(ctx, session, m[1], f); }
  } catch (e) { if (e instanceof UserError) return go(back, e.message, 'err'); throw e; }
  return new Response('Not found', { status: 404, headers: web.SECURITY_HEADERS });
}
/** Every table by name, because foreign keys may be off on the connection. */
export const removePortfolio = (ctx, id) => ctx.db.batch([
  ['DELETE FROM portfolio_requests WHERE from_id=? OR to_id=?', [id, id]], ['DELETE FROM portfolio_reports WHERE portfolio_id=?', [id]],
  ['DELETE FROM portfolio_projects WHERE portfolio_id=?', [id]], ['DELETE FROM portfolios WHERE id=?', [id]],
]);
