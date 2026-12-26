import test from 'node:test';
import assert from 'node:assert/strict';
import { SKILLS, TIERS, PERMISSIONS, BADGE_ROLES } from '../config/marketplace-roles.ts';
import { world, d, BASE, R, visible } from './dash-harness.mjs';
import { USERS, PNG, SITE, STAFF } from './harness.mjs';
import { signMarketBody } from '../src/worker/marketplace-api.mjs';

const SECRET = 'm'.repeat(40);
const SLUGS = SKILLS.map(s => s.slug), KEYS = ['STARTER', 'EVOLVING', 'MASTER'];
const roleOf = (slug, tier) => `60000000000${SLUGS.indexOf(slug)}${tier}00`.padEnd(18, '0');
const chanOf = (type, slug) => `5${type === 'LFD' ? 1 : 2}000000000${SLUGS.indexOf(slug)}0000`.padEnd(18, '0');
const LOGS = '910000000000000001', STAFF_CH = '910000000000000002';
const TRUSTED = '920000000000000001', FAMOUS = '920000000000000002';
const mconf = () => ({
  BADGE_ROLES: { TRUSTED_DEVELOPER: { role: TRUSTED, label: 'Trusted Developer' }, FAMOUS_DEVELOPER: { role: FAMOUS, label: 'Contributed to 5M+ Visits' } },
  SKILLS, TIERS, PERMISSIONS, POSTING_LOGS_CHANNEL_ID: LOGS, MARKETPLACE_STAFF_CHANNEL_ID: STAFF_CH,
  SKILL_ROLES: Object.fromEntries(SLUGS.map(s => [s, Object.fromEntries(KEYS.map((k, i) => [k, roleOf(s, i + 1)]))])),
  LISTING_CHANNELS: Object.fromEntries(['LFD', 'FH'].map(t => [t, Object.fromEntries(SLUGS.map(s => [s, chanOf(t, s)]))])),
});

async function boot(config = mconf()) {
  const w = await world({ STAFF_API_SECRET: SECRET, BOT_API_URL: 'https://bot.test' }, { marketplaceConfig: config });
  const { h } = w;
  const jar = {};
  async function member(key) { // a signed-in visitor on the main site
    const { cookie } = await h.signIn(key);
    const get = async (path, init = {}) => { const r = await h.request(path, { cookie, ...init }); const html = await r.clone().text(); return Object.assign(r, { html, text: visible(html) }); };
    const csrf = async () => (await get('/marketplace/mine')).html.match(/name="csrf" value="([a-f0-9]+)"/)?.[1] ?? (await get('/marketplace/new/lfd')).html.match(/name="csrf" value="([a-f0-9]+)"/)[1];
    const post = async (path, fields = {}, files = {}) => {
      const body = new FormData(); body.set('csrf', await csrf());
      for (const [k, v] of Object.entries(fields)) body.set(k, v);
      for (const [k, list] of Object.entries(files)) for (const f of [].concat(list)) body.append(k, new File([f], 'x.png', { type: 'image/png' }));
      const r = await h.request(path, { method: 'POST', cookie, body });
      const html = await r.clone().text();
      return Object.assign(r, { html, text: visible(html), flash: (() => { const c = r.headers.getSetCookie().find(x => x.startsWith('__Host-dl_mk=') && !x.includes('Max-Age=0')); return c ? JSON.parse(decodeURIComponent(c.split(';')[0].slice(13))).m : null; })() });
    };
    return { get, post, cookie };
  }
  const staff = async (n, name, ...roles) => w.as(n, name, ...roles);
  return { ...w, h, member, staff, jar };
}
const lfd = (o = {}) => ({ title: 'Need a UI scripter', description: 'Looking for a scripter to build the inventory UI for my obby game over two weeks.', category: 'scripter', amount: '500', method: 'robux', pay: 'upfront', links: 'https://example.com/ref', ...o });
const fh = (o = {}) => ({ title: 'Scripter for hire', description: 'I build gameplay systems and tools, with six years of experience in Luau.', category: 'scripter', amount: '25', method: 'paypal', pay: 'hourly', ...o });
const idOf = r => r.flash?.match(/MK-[A-Z0-9]{8}|SK-[A-Z0-9]{8}/)?.[0];

test('a valid LFD listing is queued with an ID and position, and the amount rules are enforced twice', async () => {
  const t = await boot(), p = await t.member('other');
  const form = await p.get('/marketplace/new/lfd');
  assert.match(form.html, /min="0.01"/); assert.match(form.html, /name="amount"/);
  for (const amount of ['0', '-5', 'abc', '', '0.001']) {
    const r = await p.post('/marketplace/new/lfd', lfd({ amount }));
    assert.equal(r.status, 400, amount); assert.match(r.text, /greater than zero|payment amount/i);
  }
  assert.match((await p.post('/marketplace/new/lfd', lfd({ amount: '10.5' }))).text, /whole number/);
  const ok = await p.post('/marketplace/new/lfd', lfd(), { images: PNG });
  assert.equal(ok.status, 303); const id = idOf(ok); assert.ok(id); assert.match(ok.flash, /number 1 in the LFD queue/);
  const [row] = await t.h.query('SELECT status, amount_hundredths, type FROM marketplace_posts WHERE id=?', [id]);
  assert.deepEqual([row.status, Number(row.amount_hundredths), row.type], ['queued', 50000, 'LFD']);
  assert.equal((await t.h.request(`/marketplace/p/${id}`)).status, 404); // not public until approved
  assert.match((await p.get('/marketplace/mine')).text, new RegExp(`${id}.*In Queue.*Queue position 1`));
  assert.match((await p.post('/marketplace/new/lfd', lfd())).text, /already have this listing/);
  assert.equal((await p.post('/marketplace/new/lfd', lfd({ title: 'x' }))).status, 400);
});

test('FH needs past work, shows verified skills from Discord only, and the form can’t claim one', async () => {
  const t = await boot();
  t.h.discord.members.get(USERS.other[0]).push(roleOf('scripter', 2));
  const p = await t.member('other');
  assert.equal((await p.post('/marketplace/new/fh', fh())).status, 400);
  const ok = await p.post('/marketplace/new/fh', { ...fh(), skills: 'Master VFX Designer' }, { images: PNG });
  const id = idOf(ok);
  const [row] = await t.h.query('SELECT skills_json FROM marketplace_posts WHERE id=?', [id]);
  assert.deepEqual(JSON.parse(row.skills_json), ['Evolving Scripter']);
});

test('queues are separate, oldest first, and positions move up when someone leaves', async () => {
  const t = await boot(), a = await t.member('other'), b = await t.member('troll');
  const one = idOf(await a.post('/marketplace/new/lfd', lfd())); t.h.advance(5);
  const two = idOf(await b.post('/marketplace/new/lfd', lfd()));
  const three = idOf(await b.post('/marketplace/new/fh', fh(), { images: PNG }));
  assert.match((await b.get('/marketplace/mine')).text, new RegExp(`${two}.*position 2`));
  assert.match((await b.get('/marketplace/mine')).text, new RegExp(`${three}.*position 1`)); // FH queue is its own
  const mod = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'BASE'));
  assert.match((await mod.get('/market/lfd')).text, new RegExp(`#1 ${one}.*#2 ${two}`));
  await mod.post(`/market/lfd/${one}/approve`);
  assert.match((await b.get('/marketplace/mine')).text, new RegExp(`${two}.*position 1`));
});

test('approval publishes once to the right channel, hides the approver, and rejection publishes nothing', async () => {
  const t = await boot(), p = await t.member('other');
  const id = idOf(await p.post('/marketplace/new/lfd', lfd({ category: 'vfx' }), { images: [PNG, PNG] }));
  const rej = idOf(await p.post('/marketplace/new/lfd', lfd({ title: 'Another job', description: 'A different job description that is long enough to pass.' })));
  const mod = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'BASE'));
  assert.equal((await mod.post(`/market/lfd/${rej}/reject`, { reason: '' })).flash, 'A reason is required (at least 5 characters).');
  await mod.post(`/market/lfd/${rej}/reject`, { reason: 'Too vague to hire for' });
  assert.equal(t.h.discord.posts.filter(x => x.channel !== STAFF_CH).length, 0);
  assert.equal((await t.h.request(`/marketplace/p/${rej}`)).status, 404);
  assert.match((await p.get('/marketplace/mine')).text, /Rejected.*Too vague to hire for/);
  const res = await mod.post(`/market/lfd/${id}/approve`);
  assert.equal(res.flash, 'Approved and published.');
  await mod.post(`/market/lfd/${id}/approve`); await mod.post(`/market/lfd/${id}/publish`);
  const sent = t.h.discord.posts.filter(x => x.method === 'POST' && x.channel === chanOf('LFD', 'vfx'));
  assert.equal(sent.length, 1);
  const embed = sent[0].body.embeds[0];
  assert.match(embed.footer.text, new RegExp(`Post ID: ${id} • Approved`));
  assert.equal(sent[0].body.embeds.length, 2); // the second image rides along as a gallery embed
  assert.deepEqual(sent[0].body.components[0].components.map(c => c.label), ['Report Post', 'Contact', 'Remove Post', 'View on website']);
  assert.ok(!JSON.stringify(sent[0].body).includes('Maya'));
  const pub = await t.h.request(`/marketplace/p/${id}`); const html = await pub.text();
  assert.equal(pub.status, 200); assert.ok(!html.includes('Maya'));
  assert.match(await (await t.h.request('/marketplace?q=inventory')).text(), new RegExp(id));
  assert.ok(!(await (await t.h.request('/marketplace')).text()).includes(rej));
  const [row] = await t.h.query('SELECT reviewer_name FROM marketplace_posts WHERE id=?', [id]);
  assert.equal(row.reviewer_name, 'Maya'); // kept internally
  assert.equal((await t.h.query('SELECT message_id FROM marketplace_post_publications WHERE post_id=?', [id]))[0].message_id, sent[0].id.toString());
  assert.equal(t.h.discord.dms.filter(x => x.to === USERS.other[0]).length >= 3, true);
});

test('a failed Discord post is recorded, never reported as success, and can be retried', async () => {
  const t = await boot(), p = await t.member('other');
  const id = idOf(await p.post('/marketplace/new/lfd', lfd()));
  const senior = await t.staff(2, 'Sol', BASE, d('MARKETPLACE_STAFF', 'SENIOR')), base = await t.staff(3, 'Bo', BASE, d('MARKETPLACE_STAFF', 'BASE'));
  t.h.discord.failures.set(`POST /channels/${chanOf('LFD', 'scripter')}`, { status: 403, code: 50013 });
  const res = await senior.post(`/market/lfd/${id}/approve`);
  assert.match(res.flash, /Approved and live on the website, but Discord didn’t get it/);
  assert.equal((await base.post(`/market/lfd/${id}/publish`)).status, 403);
  t.h.discord.failures.clear();
  assert.equal((await senior.post(`/market/lfd/${id}/publish`)).flash, 'Posted in Discord.');
  assert.equal(t.h.discord.posts.filter(x => x.method === 'POST' && x.channel === chanOf('LFD', 'scripter')).length, 1);
});

test('a forum channel gets a post of its own, and taking the listing down edits that post', async () => {
  const t = await boot(), p = await t.member('other'), chan = chanOf('LFD', 'scripter');
  const id = idOf(await p.post('/marketplace/new/lfd', lfd()));
  const mod = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'SENIOR'));
  t.h.discord.failures.set(`POST /channels/${chan}/messages`, { status: 400, code: 50008 });
  assert.equal((await mod.post(`/market/lfd/${id}/approve`)).flash, 'Approved and published.');
  const thread = t.h.discord.posts.find(x => x.thread);
  assert.equal(thread.body.name, 'Need a UI scripter'); assert.ok(thread.body.message.embeds[0].title);
  await mod.post(`/market/lfd/${id}/remove`, { reason: 'No longer needed' });
  assert.ok(t.h.discord.posts.some(x => x.method === 'PATCH' && x.channel === thread.id && x.body.embeds[0].description === 'This listing was removed.'));
});

test('listings approved before their channel was set up are posted by the hourly run, once', async () => {
  const t = await boot(), p = await t.member('other'), chan = chanOf('LFD', 'scripter');
  const id = idOf(await p.post('/marketplace/new/lfd', lfd()));
  const mod = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'BASE'));
  await mod.post(`/market/lfd/${id}/approve`);
  const sent = () => t.h.discord.posts.filter(x => x.method === 'POST' && x.channel === chan).length;
  assert.equal(sent(), 1);
  await t.h.query("UPDATE marketplace_post_publications SET state='failed', channel_id='unset', message_id=NULL WHERE post_id=?", [id]);
  await t.h.cron(); await t.h.cron();
  assert.equal(sent(), 2);
});

test('staff permissions: non-staff are refused, and a take-over is Senior and above', async () => {
  const t = await boot(), p = await t.member('other');
  const id = idOf(await p.post('/marketplace/new/lfd', lfd()));
  const nobody = await t.staff(9, 'Nia', BASE);
  assert.equal((await nobody.get('/market/lfd')).status, 403);
  assert.equal((await nobody.post(`/market/lfd/${id}/approve`)).status, 403);
  const a = await t.staff(1, 'Ann', BASE, d('MARKETPLACE_STAFF', 'BASE')), b = await t.staff(2, 'Ben', BASE, d('MARKETPLACE_STAFF', 'BASE')), s = await t.staff(3, 'Sol', BASE, d('MARKETPLACE_STAFF', 'SENIOR'));
  await a.post(`/market/lfd/${id}/review`);
  assert.match((await b.get(`/market/lfd/${id}`)).text, /Ann is reviewing this/);
  assert.match((await b.post(`/market/lfd/${id}/approve`)).flash, /already decided, or someone else/);
  assert.equal((await t.h.query('SELECT status FROM marketplace_posts WHERE id=?', [id]))[0].status, 'reviewing');
  assert.match((await s.get(`/market/lfd/${id}`)).text, /Take over review/);
  await s.post(`/market/lfd/${id}/review`);
  assert.equal((await t.h.query('SELECT reviewer_name FROM marketplace_posts WHERE id=?', [id]))[0].reviewer_name, 'Sol');
});

test('the bot API: /status shows only your own items; contact, report and remove are checked server-side', async () => {
  const t = await boot(), p = await t.member('other'), q = await t.member('troll');
  const mine = idOf(await p.post('/marketplace/new/lfd', lfd())); t.h.advance(5); const theirs = idOf(await q.post('/marketplace/new/lfd', lfd({ title: 'Someone else’s job' })));
  const call = async body => {
    const raw = JSON.stringify(body), ts = t.h.now();
    const res = await t.h.request('/internal/marketplace', { method: 'POST', body: raw, headers: { 'x-staff-timestamp': String(ts), 'x-staff-signature': await signMarketBody(SECRET, ts, raw) } });
    return res.json();
  };
  const st = await call({ action: 'status', userId: USERS.other[0] });
  assert.deepEqual(st.posts.map(x => x.id), [mine]); assert.equal(st.posts[0].status, 'In Queue'); assert.equal(st.posts[0].position, 1);
  assert.ok(!JSON.stringify(st).includes(theirs));
  const bad = await t.h.request('/internal/marketplace', { method: 'POST', body: '{}', headers: { 'x-staff-timestamp': String(t.h.now()), 'x-staff-signature': 'f'.repeat(64) } });
  assert.equal(bad.status, 401);
  const mod = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'BASE')), trial = await t.staff(2, 'Tia', BASE, d('MARKETPLACE_STAFF', 'TRIAL'));
  await mod.post(`/market/lfd/${mine}/approve`);
  assert.equal((await call({ action: 'contact', userId: mod.id, postId: mine })).userId, USERS.other[0]);
  assert.match((await call({ action: 'report', userId: USERS.other[0], postId: mine, reason: 'spam spam' })).error, /own listing/);
  assert.equal((await call({ action: 'report', userId: USERS.troll[0], postId: mine, reason: 'looks like a scam' })).reported, true);
  assert.equal((await call({ action: 'report', userId: USERS.troll[0], postId: mine, reason: 'looks like a scam' })).already, true);
  assert.match((await mod.get('/market/reports')).text, /looks like a scam/);
  assert.match((await call({ action: 'remove', userId: trial.id, postId: mine })).error, /Only Marketplace Staff/);
  assert.match((await call({ action: 'remove', userId: USERS.troll[0], postId: mine })).error, /Only Marketplace Staff/);
  const gone = await call({ action: 'remove', userId: mod.id, postId: mine });
  assert.equal(gone.removed, true);
  assert.equal((await t.h.request(`/marketplace/p/${mine}`)).status, 404);
  assert.ok(t.h.discord.posts.some(x => x.method === 'PATCH' && /was removed/.test(JSON.stringify(x.body))));
  assert.equal((await t.h.query("SELECT status FROM marketplace_reports WHERE post_id=?", [mine]))[0].status, 'actioned');
  const ana = await t.staff(3, 'Ana', BASE); await mod.post(`/market/lfd/${theirs}/approve`);
  assert.match((await call({ action: 'remove', userId: ana.id, postId: theirs })).error, /Only Marketplace Staff/);
  await t.h.query("INSERT INTO staff_teams VALUES ('user',?,'marketplace','test',0)", [ana.id]);
  assert.equal((await call({ action: 'remove', userId: ana.id, postId: theirs })).removed, true, 'added with /staff');
});

const skillForm = (o = {}, n = 3) => ({ target: 'scripter:1', experience: 'Four years building Roblox systems in Luau.', ai: 'none', example_links: Array.from({ length: n }, (_, i) => `https://example.com/work${i}`).join('\n'), proof_links: 'https://create.roblox.com/store/asset/1', ...o });

test('skill applications: sequential tiers, example counts, YouTube-only video, proof and duplicates', async () => {
  const t = await boot(), p = await t.member('other');
  assert.match((await p.get('/marketplace/skill')).html, /Applying: Starter Scripter/);
  assert.ok(!(await p.get('/marketplace/skill')).html.includes('Evolving Scripter</option>'));
  assert.match((await p.post('/marketplace/skill', skillForm({ target: 'scripter:2' }))).flash, /can’t apply for that right now/);
  assert.match((await p.post('/marketplace/skill', skillForm({ target: 'scripter:3' }))).flash, /can’t apply for that right now/);
  assert.match((await p.post('/marketplace/skill', skillForm({}, 2))).flash, /at least 3 work examples. You added 2/);
  assert.match((await p.post('/marketplace/skill', skillForm({}, 16))).flash, /Add up to 15/);
  assert.match((await p.post('/marketplace/skill', skillForm({ example_videos: 'https://vimeo.com/123' }))).flash, /YouTube links/);
  assert.match((await p.post('/marketplace/skill', skillForm({ example_links: 'https://youtu.be/abc\nhttps://example.com/a\nhttps://example.com/b' }))).flash, /Videos box/);
  assert.match((await p.post('/marketplace/skill', skillForm({ proof_links: '' }))).flash, /proof that the work is yours/);
  assert.match((await p.post('/marketplace/skill', skillForm({ ai: 'maybe' }))).flash, /generative AI/);
  const ok = await p.post('/marketplace/skill', skillForm({ example_videos: 'https://www.youtube.com/watch?v=abc' }, 2), { proof_images: PNG });
  const id = idOf(ok); assert.ok(id); assert.match(ok.flash, /number 1 in the skill queue/);
  assert.match((await p.post('/marketplace/skill', skillForm({ target: 'scripter:1' }))).flash, /can’t apply for that right now/); // pending: no duplicates
  const kinds = (await t.h.query('SELECT kind FROM skill_application_examples WHERE application_id=? ORDER BY kind', [id])).map(r => r.kind);
  assert.deepEqual(kinds, ['link', 'link', 'youtube']);
});

test('approving a skill assigns the role, posts the log, then deletes the private evidence; the next tier opens up', async () => {
  const t = await boot(), p = await t.member('other');
  const id = idOf(await p.post('/marketplace/skill', skillForm({}, 3), { example_images: [PNG], proof_images: PNG }));
  const [ex] = await t.h.query("SELECT id FROM skill_application_examples WHERE application_id=? AND kind='image'", [id]);
  const mod = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'BASE'));
  const file = `/market/file/example/${ex.id}`;
  assert.equal((await mod.get(file)).status, 200);
  assert.notEqual((await t.h.request(`${STAFF}${file}`)).headers.get('content-type'), 'image/png'); // not signed in
  assert.equal((await t.h.request(`/marketplace/media/${ex.id}`)).status, 404); // never on the public site
  const res = await mod.post(`/market/skills/${id}/approve`);
  assert.equal(res.flash, 'Approved and the role is assigned.');
  assert.ok(t.h.discord.members.get(USERS.other[0]).includes(roleOf('scripter', 1)));
  const log = t.h.discord.posts.find(x => x.channel === LOGS);
  assert.ok(log); const fields = Object.fromEntries(log.body.embeds[0].fields.map(f => [f.name, f.value]));
  assert.equal(fields.Application, id); assert.equal(fields.Decision, 'Approved'); assert.equal(fields.Reviewer, 'Maya'); assert.match(fields.Applicant, /other/);
  const [row] = await t.h.query('SELECT role_state, log_state, evidence_purged_at FROM skill_applications WHERE id=?', [id]);
  assert.deepEqual([row.role_state, row.log_state, row.evidence_purged_at != null], ['granted', 'posted', true]);
  assert.equal((await t.h.query('SELECT COUNT(*) n FROM skill_application_evidence WHERE application_id=? AND (data IS NOT NULL OR url IS NOT NULL)', [id]))[0].n, 0);
  assert.equal((await mod.get(file)).status, 404);
  assert.match((await t.h.query('SELECT body FROM marketplace_notifications WHERE ref=?', [id])).map(r => r.body).join(' '), /role has been assigned/);
  assert.match((await p.get('/marketplace/skill')).html, /Upgrading: Evolving Scripter/);
  assert.ok(t.h.discord.dms.some(x => x.to === USERS.other[0] && /Starter Scripter/.test(JSON.stringify(x))));
  assert.match((await mod.get('/market/history')).text, new RegExp(id));
});

test('role and log failures are recorded honestly, evidence is kept until the log is posted, and retries work', async () => {
  const t = await boot(), p = await t.member('other');
  const id = idOf(await p.post('/marketplace/skill', skillForm({}, 3), { proof_images: PNG }));
  const mod = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'BASE')), sen = await t.staff(2, 'Sol', BASE, d('MARKETPLACE_STAFF', 'SENIOR'));
  t.h.discord.failures.set('PUT /guilds', { status: 403, code: 50013 });
  t.h.discord.failures.set(`POST /channels/${LOGS}`, { status: 500, code: 0 });
  const res = await mod.post(`/market/skills/${id}/approve`);
  assert.match(res.flash, /Approved, but the Discord role wasn’t assigned/); assert.match(res.flash, /staff log wasn’t posted, so the files are kept/);
  const [row] = await t.h.query('SELECT role_state, log_state, evidence_purged_at FROM skill_applications WHERE id=?', [id]);
  assert.deepEqual([row.role_state, row.log_state, row.evidence_purged_at], ['failed', 'failed', null]);
  assert.match((await t.h.query('SELECT body FROM marketplace_notifications WHERE ref=?', [id])).map(r => r.body).join(' '), /hasn’t been assigned yet/);
  assert.ok(!t.h.discord.members.get(USERS.other[0]).includes(roleOf('scripter', 1)));
  assert.equal((await mod.post(`/market/skills/${id}/role`)).status, 403); // Base can't retry
  t.h.discord.failures.clear();
  assert.equal((await sen.post(`/market/skills/${id}/role`)).flash, 'Role assigned, and they’ve been told.');
  assert.equal((await sen.post(`/market/skills/${id}/log`)).flash, 'Posted to the staff log. Uploaded files deleted.');
  assert.equal((await t.h.query('SELECT evidence_purged_at FROM skill_applications WHERE id=?', [id]))[0].evidence_purged_at != null, true);
});

test('skill rejection needs a reason, tells the person, logs it and deletes the evidence; Trial staff only see Starter', async () => {
  const t = await boot(), p = await t.member('other'), q = await t.member('troll');
  t.h.discord.members.get(USERS.troll[0]).push(roleOf('ui', 1));
  const starter = idOf(await p.post('/marketplace/skill', skillForm({}, 3), { proof_images: PNG }));
  const evolving = idOf(await q.post('/marketplace/skill', skillForm({ target: 'ui:2' }, 3)));
  const trial = await t.staff(1, 'Tia', BASE, d('MARKETPLACE_STAFF', 'TRIAL'));
  const list = await trial.get('/market/skills');
  assert.ok(list.text.includes(starter) && !list.text.includes(evolving));
  assert.equal((await trial.get(`/market/skills/${evolving}`)).status, 403);
  assert.equal((await trial.post(`/market/skills/${evolving}/approve`)).status, 403);
  assert.match((await trial.post(`/market/skills/${starter}/reject`, { reason: 'no' })).flash, /at least 5 characters/);
  await trial.post(`/market/skills/${starter}/reject`, { reason: 'The examples were not your own work' });
  assert.match((await p.get('/marketplace/mine')).text, /Rejected.*The examples were not your own work/);
  const log = t.h.discord.posts.find(x => x.channel === LOGS);
  assert.equal(log.body.embeds[0].fields.find(f => f.name === 'Reason').value, 'The examples were not your own work');
  assert.equal((await t.h.query('SELECT evidence_purged_at FROM skill_applications WHERE id=?', [starter]))[0].evidence_purged_at != null, true);
  assert.match((await p.post('/marketplace/skill', skillForm({}, 3))).flash, /Skill application|number 1|SK-/); // a rejected one doesn't block trying again
});

test('decisions and the audit trail are immutable', async () => {
  const t = await boot(), p = await t.member('other');
  const id = idOf(await p.post('/marketplace/new/lfd', lfd()));
  await assert.rejects(t.h.client.execute({ sql: 'UPDATE marketplace_posts SET amount_hundredths=1 WHERE id=?', args: [id] }), /cannot be edited/i);
  await assert.rejects(t.h.client.execute({ sql: 'DELETE FROM marketplace_posts WHERE id=?', args: [id] }), /cannot be deleted/i);
  await assert.rejects(t.h.client.execute({ sql: 'DELETE FROM marketplace_audit_logs' }), /cannot be deleted/i);
  await assert.rejects(t.h.client.execute({ sql: "INSERT INTO marketplace_posts (id,type,category,user_discord_id,user_username,title,description,amount_hundredths,payment_method,payment_type,dedupe_hash,created_at,updated_at) VALUES ('MK-ZZZZZZZZ','LFD','ui','1','a','t','d',0,'robux','upfront','h',1,1)" }), /CHECK/i);
});

test('the sidebar shows the Marketplace section to its staff only, and the public pages work signed out', async () => {
  const t = await boot();
  const m = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'BASE')), n = await t.staff(2, 'Nia', BASE);
  assert.match((await m.get('/')).text, /Marketplace Announcements Chat LFD Posts FH Posts Skill Applications Portfolios Review History/);
  assert.ok(!(await n.get('/')).text.includes('LFD Posts'));
  const html = await (await t.h.request('/marketplace')).text();
  assert.match(html, /Looking For Developers/); assert.match(html, /For Hire/); assert.match(html, /No listings yet/);
  assert.match(await (await t.h.request('/marketplace/skill')).text(), /Sign in with Discord to apply/);
  assert.equal((await t.h.request('/marketplace/new/lfd')).status, 303);
  assert.equal((await t.h.request('/marketplace/mine')).status, 303);
});

test('POSTs need our own origin and a CSRF token', async () => {
  const t = await boot(), p = await t.member('other');
  const body = () => { const f = new FormData(); for (const [k, v] of Object.entries(lfd())) f.set(k, v); return f; };
  assert.equal((await t.h.request('/marketplace/new/lfd', { method: 'POST', cookie: p.cookie, body: body() })).status, 403);
  const b = body(); b.set('csrf', 'a'.repeat(64));
  assert.equal((await t.h.request('/marketplace/new/lfd', { method: 'POST', cookie: p.cookie, body: b, headers: { origin: 'https://evil.example' } })).status, 403);
});

test('config/marketplace-roles.ts is complete: every skill, tier and channel is a placeholder or a real ID', async () => {
  const cfg = await import('../config/marketplace-roles.ts');
  const ok = v => /^(CONFIGURE_ROLE_ID|CONFIGURE_CHANNEL_ID|\d{5,25})$/.test(v);
  assert.equal(cfg.SKILLS.length, 7); assert.deepEqual([...cfg.TIERS], ['Starter', 'Evolving', 'Master']);
  for (const s of cfg.SKILLS) {
    for (const k of KEYS) assert.ok(ok(cfg.SKILL_ROLES[s.slug][k]), `${s.slug} ${k}`);
    for (const t of ['LFD', 'FH']) assert.ok(ok(cfg.LISTING_CHANNELS[t][s.slug]), `${t} ${s.slug}`);
  }
  assert.ok(ok(cfg.POSTING_LOGS_CHANNEL_ID));
  assert.equal(cfg.BADGE_ROLES.TRUSTED_DEVELOPER.label, 'Trusted Developer'); assert.equal(cfg.BADGE_ROLES.FAMOUS_DEVELOPER.label, 'Contributed to 5M+ Visits');
  for (const b of Object.values(cfg.BADGE_ROLES)) assert.ok(ok(b.role));
  for (const r of ['TRIAL', 'BASE', 'SENIOR', 'HEAD']) assert.ok(cfg.PERMISSIONS[r]);
});

test('Trusted Developer and 5M+ Visits badges show on FH listings (site and Discord) and never on LFD', async () => {
  const t = await boot();
  t.h.discord.members.get(USERS.other[0]).push(TRUSTED, FAMOUS);
  const p = await t.member('other');
  const f = idOf(await p.post('/marketplace/new/fh', fh(), { images: PNG })), l = idOf(await p.post('/marketplace/new/lfd', lfd()));
  const mod = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'BASE'));
  await mod.post(`/market/fh/${f}/approve`); await mod.post(`/market/lfd/${l}/approve`);
  const fhPost = t.h.discord.posts.find(x => x.channel === chanOf('FH', 'scripter')), lfdPost = t.h.discord.posts.find(x => x.channel === chanOf('LFD', 'scripter'));
  assert.deepEqual(fhPost.body.embeds[0].fields.find(x => x.name === 'Badges').value, 'Trusted Developer\nContributed to 5M+ Visits');
  assert.ok(!JSON.stringify(lfdPost.body).includes('Badges'));
  const page = await (await t.h.request(`/marketplace/p/${f}`)).text();
  assert.match(page, /Trusted Developer/); assert.match(page, /Contributed to 5M\+ Visits/);
  assert.match(await (await t.h.request('/marketplace')).text(), /Contributed to 5M\+ Visits/);
  assert.ok(!(await (await t.h.request(`/marketplace/p/${l}`)).text()).includes('Trusted Developer'));
});

test('a badge earned after submitting is picked up when the listing is published, and nobody can type one', async () => {
  const t = await boot(), p = await t.member('other');
  const id = idOf(await p.post('/marketplace/new/fh', { ...fh(), badges: 'Trusted Developer' }, { images: PNG }));
  assert.equal((await t.h.query('SELECT badges_json FROM marketplace_posts WHERE id=?', [id]))[0].badges_json, '[]');
  t.h.discord.members.get(USERS.other[0]).push(FAMOUS);
  const mod = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'BASE'));
  await mod.post(`/market/fh/${id}/approve`);
  assert.equal((await t.h.query('SELECT badges_json FROM marketplace_posts WHERE id=?', [id]))[0].badges_json, '["Contributed to 5M+ Visits"]');
});

test('the Market Rules are public, linked from the form, and replace the old Network pages', async () => {
  const t = await boot(), res = await t.h.request('/marketplace/rules'), html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /<h1>Market Rules<\/h1>/); assert.match(html, /What isn’t allowed/); assert.doesNotMatch(html, /DevLounge Network|\*\*/);
  for (const path of ['', '/policy', '/docs/tutorial']) {
    const old = await t.h.request(`/cross-posting${path}`);
    assert.equal(old.headers.get('location'), '/marketplace/rules');
  }
  assert.match((await (await t.member('other')).get('/marketplace/new/lfd')).html, /href="\/marketplace\/rules">Market Rules/);
});

test('search engines may list the rules and skill roles, but nothing with a member in it', async () => {
  const t = await boot(), p = await t.member('other');
  const mine = idOf(await p.post('/marketplace/new/lfd', lfd())), mod = await t.staff(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'BASE'));
  await mod.post(`/market/lfd/${mine}/approve`);
  for (const path of ['/marketplace/rules', '/marketplace/skill']) {
    const res = await t.h.request(path), html = await res.text();
    assert.equal(res.status, 200); assert.equal(res.headers.get('x-robots-tag'), null, path); assert.doesNotMatch(html, /noindex/, path);
    assert.ok(html.includes(`<link rel="canonical" href="${SITE}${path}">`)); assert.match(html, /name="description" content="[^"]{50,200}"/);
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match((await p.get(path)).headers.get('x-robots-tag'), /noindex/, 'signed in');
  }
  for (const path of ['/marketplace', `/marketplace/p/${mine}`, '/portfolios', '/marketplace/p/MK-NOTHING1']) {
    const res = await t.h.request(path); assert.match(res.headers.get('x-robots-tag'), /noindex/, path); assert.match(await res.text(), /noindex/, path);
  }
});
