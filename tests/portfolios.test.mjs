import test from 'node:test';
import assert from 'node:assert/strict';
import { world, d, BASE, visible } from './dash-harness.mjs';
import { USERS, PNG } from './harness.mjs';
import { fit } from '../src/worker/portfolios.mjs';

async function boot() {
  const w = await world({ STAFF_API_SECRET: 's'.repeat(40) }), { h } = w;
  async function member(key) {
    const { cookie } = await h.signIn(key), m = { id: USERS[key][0] };
    m.get = async path => { const r = await h.request(path, { cookie }), html = await r.clone().text(); return Object.assign(r, { html, text: visible(html) }); };
    m.post = async (path, fields = {}, file) => {
      const body = new FormData(); body.set('csrf', (await m.get('/portfolios/mine')).html.match(/name="csrf" value="([a-f0-9]+)"/)[1]);
      for (const [k, v] of Object.entries(fields)) for (const x of [].concat(v)) body.append(k, x);
      if (file) body.set('image', new File([file], 'a.png', { type: 'image/png' }));
      const r = await h.request(path, { method: 'POST', cookie, body }), c = r.headers.getSetCookie().find(x => x.startsWith('__Host-dl_mk=') && !x.includes('Max-Age=0'));
      return Object.assign(r, { flash: c ? JSON.parse(decodeURIComponent(c.split(';')[0].split('=')[1])).m : null, text: visible(await r.clone().text()) });
    };
    m.pf = async () => (await h.query('SELECT id FROM portfolios WHERE user_discord_id=?', [m.id]))[0]?.id;
    return m;
  }
  const staff = await w.as(1, 'Maya', BASE, d('MARKETPLACE_STAFF', 'SENIOR'));
  const project = async () => (await h.query("SELECT id FROM portfolio_projects WHERE status='queued' ORDER BY rowid DESC LIMIT 1"))[0].id;
  const live = async (key, fields) => { const m = await member(key); await m.post('/portfolios/mine', fields); await m.post('/portfolios/mine/projects', { title: `Work by ${key}` }, PNG); await staff.post(`/market/portfolios/projects/${await project()}/approve`); return m; };
  return { ...w, h, member, staff, project, live };
}
const about = (skills, wants = [], more = {}) => ({ headline: 'I make simulators', about: 'Six years of building games for fun <b>and</b> work.', skills, wants, project: 'any', matching: '1', ...more });

test('a portfolio is private until staff approve a project, and its picture too', async () => {
  const t = await boot(), a = await t.member('other');
  assert.equal((await t.h.request('/portfolios')).status, 200);
  assert.equal((await t.h.request('/portfolios/mine', { redirect: 'manual' })).status, 303);
  assert.match((await a.post('/portfolios/mine', about([]))).text, /Pick at least one/);
  assert.match((await a.post('/portfolios/mine', about(['scripter', 'nonsense'], ['ui']))).flash, /first project/);
  const id = await a.pf();
  assert.match((await a.post('/portfolios/mine/projects', { title: 'Obby' })).flash, /picture/);
  assert.match((await a.post('/portfolios/mine/projects', { title: 'Obby', url: 'javascript:alert(1)' }, PNG)).flash, /https/);
  await a.post('/portfolios/mine/projects', { title: 'Obby', url: 'https://www.roblox.com/games/1' }, PNG);
  const pic = await t.project();
  for (const path of [`/portfolios/${id}`, `/portfolios/image/${pic}`]) { assert.equal((await t.h.request(path)).status, 404, path); assert.equal((await a.get(path)).status, path.includes('image') ? 200 : 303, path); }
  assert.equal((await a.get(`/portfolios/${USERS.other[1]}`)).status, 200); assert.equal((await t.h.request(`/portfolios/${USERS.other[1]}`)).status, 404);
  assert.match((await t.staff.get('/market/portfolios')).text, /Obby/);
  assert.equal((await t.staff.get(`/market/portfolio-image/${pic}`)).status, 200);
  assert.match((await t.staff.post(`/market/portfolios/projects/${pic}/approve`)).flash, /live/);
  assert.match((await t.staff.post(`/market/portfolios/projects/${pic}/approve`)).flash, /already/);
  const html = await (await t.h.request(`/portfolios/${USERS.other[1]}`)).text();
  assert.ok(html.includes('&lt;b&gt;and') && !html.includes(a.id), 'escaped, and no Discord ID');
  assert.equal((await t.h.request(`/portfolios/image/${pic}`)).status, 200);
  assert.ok((await (await t.h.request('/portfolios?skill=scripter')).text()).includes(id));
  assert.ok(!(await (await t.h.request('/portfolios?skill=vfx')).text()).includes(id));
  assert.equal(t.h.discord.dms.filter(x => x.to === a.id).length, 1);
});

test('only Marketplace Staff review; rejecting needs a reason the member can see', async () => {
  const t = await boot(), a = await t.member('other'), nobody = await t.as(9, 'Nia', BASE), trial = await t.as(8, 'Tim', BASE, d('MARKETPLACE_STAFF', 'TRIAL'));
  await a.post('/portfolios/mine', about(['ui'])); await a.post('/portfolios/mine/projects', { title: 'Shop UI' }, PNG);
  const x = await t.project(), id = await a.pf();
  assert.equal((await nobody.get('/market/portfolios')).status, 403);
  assert.equal((await nobody.get(`/market/portfolio-image/${x}`)).status, 403);
  assert.equal((await nobody.post(`/market/portfolios/projects/${x}/approve`)).status, 403);
  assert.equal((await trial.post(`/market/portfolios/${id}/hide`, { reason: 'Not allowed to' })).status, 403);
  await t.staff.post(`/market/portfolios/projects/${x}/reject`, { reason: '' });
  assert.equal((await t.h.query('SELECT status FROM portfolio_projects WHERE id=?', [x]))[0].status, 'queued');
  await t.staff.post(`/market/portfolios/projects/${x}/reject`, { reason: 'This is from the toolbox' });
  assert.match((await a.get('/portfolios/mine')).text, /This is from the toolbox/);
  assert.equal((await t.h.request(`/portfolios/${id}`)).status, 404);
});

test('hidden stays hidden when the member saves, and nobody can touch someone else’s things', async () => {
  const t = await boot(), a = await t.live('other', about(['ui'])), b = await t.live('troll', about(['vfx'])), id = await a.pf();
  const [{ id: x }] = await t.h.query('SELECT id FROM portfolio_projects WHERE portfolio_id=?', [id]);
  await b.post(`/portfolios/mine/projects/${x}/delete`);
  assert.equal((await t.h.query('SELECT COUNT(*) n FROM portfolio_projects WHERE id=?', [x]))[0].n, 1);
  assert.match((await b.post(`/portfolios/${id}/report`, { reason: 'Stolen work, I made it' })).flash, /Thanks/);
  assert.match((await t.staff.get('/market/portfolios')).text, /Stolen work, I made it/);
  await t.staff.post(`/market/portfolios/${id}/hide`, { reason: 'Stolen work' });
  await a.post('/portfolios/mine', about(['ui']));
  assert.equal((await t.h.request(`/portfolios/${id}`)).status, 404);
  assert.equal((await t.h.request(`/portfolios/image/${x}`)).status, 404);
  assert.match((await a.post('/portfolios/mine/projects', { title: 'Again' }, PNG)).flash, /hidden/);
  await t.staff.post(`/market/portfolios/${id}/show`);
  assert.equal((await t.h.request(`/portfolios/${id}`)).status, 303);
  await a.post('/portfolios/mine/delete');
  assert.equal((await t.h.query('SELECT COUNT(*) n FROM portfolio_projects WHERE portfolio_id=?', [id]))[0].n, 0);
});

test('fit: only people who do what you want, and a two-way fit wins', () => {
  const p = (skills, wants, project = 'any', roles = []) => ({ skills_json: JSON.stringify(skills), wants_json: JSON.stringify(wants), project, roles_json: JSON.stringify(roles) });
  const me = p(['scripter'], ['ui', 'modeler'], 'paid');
  assert.equal(fit(me, p(['vfx'], ['scripter'])), null);
  const both = fit(me, p(['ui'], ['scripter'])), one = fit(me, p(['ui'], [], 'paid', ['Master UI'])), clash = fit(me, p(['ui'], [], 'fun'));
  assert.ok(both.both && !one.both && both.score > one.score && one.score > clash.score);
  assert.match(both.reasons.join(), /Does UI Designer.*Looking for Scripter/);
});

test('matchmaking: ask, one DM, accept, both know; declining is silent', async () => {
  const t = await boot(), a = await t.live('other', about(['scripter'], ['ui'])), b = await t.live('troll', about(['ui'], ['scripter'])), aid = await a.pf(), bid = await b.pf();
  assert.match((await a.get('/portfolios/matches')).text, /You both fit.*Does UI Designer/);
  const dms = m => t.h.discord.dms.filter(x => x.to === m.id).length, before = [dms(a), dms(b)];
  assert.match((await a.post(`/portfolios/${bid}/ask`)).flash, /Sent/);
  assert.match((await a.post(`/portfolios/${bid}/ask`)).flash, /already asked/);
  assert.match((await b.post(`/portfolios/${aid}/ask`)).flash, /already asked/);
  assert.equal(dms(b), before[1] + 1);
  const [{ id: rid }] = await t.h.query('SELECT id FROM portfolio_requests');
  assert.match((await a.post(`/portfolios/requests/${rid}/accept`)).flash, /already answered/, 'you can’t accept your own request');
  assert.match((await b.get('/portfolios/matches')).text, /They want to team up with you/);
  assert.match((await b.post(`/portfolios/requests/${rid}/accept`)).flash, /match/);
  assert.equal(dms(a), before[0] + 1);
  assert.match((await a.get('/portfolios/matches')).text, /Your team-ups/);
  await t.h.query("UPDATE portfolio_requests SET status='sent'");
  await b.post(`/portfolios/requests/${rid}/decline`);
  assert.equal(dms(a), before[0] + 1);
  await b.post('/portfolios/mine', about(['ui'], [], { matching: '' }));
  await t.h.query('DELETE FROM portfolio_requests');
  assert.ok(!(await a.get('/portfolios/matches')).html.includes(bid));
  assert.match((await a.post(`/portfolios/${bid}/ask`)).flash, /aren’t looking/);
});

test('the address has the username, old links lead there, and it never opens someone else’s page', async () => {
  const t = await boot(), a = await t.member('other'), [, name] = USERS.other, open = path => t.h.request(path), nice = `/portfolios/${name}`;
  await a.post('/portfolios/mine', about(['scripter'])); const id = await a.pf();
  assert.equal((await open(nice)).status, 404, 'still private'); assert.equal((await open(`/portfolios/${id}`)).status, 404, 'and it doesn’t give the name away');
  await t.live('other', about(['scripter']));
  const old = await open(`/portfolios/${id}`); assert.equal(old.status, 303); assert.equal(old.headers.get('location'), nice);
  assert.equal((await open(nice)).status, 200); assert.equal((await open(nice.toUpperCase().replace('/PORTFOLIOS', '/portfolios'))).status, 200);
  for (const path of ['nobody', 'image', 'requests', 'a%27b', 'PF-NOTHING1']) assert.equal((await open(`/portfolios/${path}`)).status, 404, path);
  assert.equal((await open('/portfolios/mine')).headers.get('location'), '/signup?return=%2Fportfolios%2Fmine');
  const b = await t.live('troll', about(['ui'])), bid = await b.pf();
  await t.h.query('UPDATE portfolios SET user_username=? WHERE id=?', [name, bid]); // took the name after a rename
  assert.equal((await open(nice)).status, 404); for (const x of [id, bid]) assert.equal((await open(`/portfolios/${x}`)).status, 200, 'both keep their own address');
  await t.h.query("UPDATE portfolios SET user_username='mine' WHERE id=?", [bid]); assert.equal((await open(`/portfolios/${bid}`)).status, 200, 'a name that is already a page');
});
