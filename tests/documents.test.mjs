import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, d, BASE, R, uid } from './dash-harness.mjs';
import { STAFF } from './harness.mjs';

const HEAD_MOD = [BASE, d('MODERATOR', 'HEAD')], HEAD_EVENT = [BASE, d('EVENT_ORGANIZER', 'HEAD')], ADMIN = [BASE, R.access.ADMINISTRATOR], FOUNDER = [BASE, R.access.EQUITY];
const doc = (audience, title, then = 'publish', body = `Secret of ${title}`) => ({ audience, title, body, then });
const write = async (c, ...a) => { const res = await c.post('/documents/new', doc(...a)); assert.equal(res.status, 303, res.text); return res.headers.get('location'); };

const GUIDES = [['all', 'Staff handbook'], ['moderator', 'Ban guide'], ['event', 'Event guide'], ['support', 'Ticket guide'], ['marketplace', 'Listing guide'], ['scam', 'Scam guide']];
/** One document for every team, and a check of exactly which ones someone can see. */
async function library() {
  const w = await world(), ada = await w.as(1, 'Ada', ...ADMIN), at = {};
  for (const [a, t] of GUIDES) at[t] = await write(ada, a, t);
  const sees = async (c, mine) => {
    const page = await c.get('/documents');
    for (const [title, path] of Object.entries(at)) {
      const may = title === 'Staff handbook' || mine === 'every' || mine.includes(title), res = await c.get(path);
      assert.equal(page.text.includes(title), may, `${c.name} list: ${title}`);
      assert.equal(res.status, may ? 200 : 404, `${c.name} page: ${title}`);
      assert.equal(res.html.includes(`Secret of ${title}`), may);
    }
  };
  return { ...w, at, sees };
}

test('each team reads its own documents and the ones for all staff, and nothing else', async () => {
  const { as, h, at, sees } = await library();
  await h.query("INSERT INTO staff_teams (subject_type, subject_id, team, added_by, created_at) VALUES ('user', ?, 'support', 'x', 1)", [uid(5)]);
  await sees(await as(2, 'Basil', BASE), []);
  await sees(await as(3, 'Tris', BASE, d('MODERATOR', 'TRIAL')), ['Ban guide']);
  await sees(await as(4, 'Evie', BASE, d('EVENT_ORGANIZER', 'BASE')), ['Event guide']);
  await sees(await as(5, 'Sue', BASE), ['Ticket guide']);
  await sees(await as(6, 'Mark', BASE, d('MARKETPLACE_STAFF', 'BASE'), d('SCAM_ASSISTANCE', 'BASE')), ['Listing guide', 'Scam guide']);
  assert.ok(!(await (await h.request(`${STAFF}${at['Ban guide']}`)).text()).includes('Secret of'), 'signed-out people get the login page');
});

test('Department Heads and founders can read every team’s documents', async () => {
  const { as, sees } = await library();
  await sees(await as(7, 'Dee', BASE, R.access.DEPARTMENT_HEAD), 'every');
  await sees(await as(8, 'Finn', ...FOUNDER), 'every');
});

test('a head writes for their own team only; administrators and founders for everyone', async () => {
  const { as, h } = await world();
  const head = await as(1, 'Hedda', ...HEAD_MOD), other = await as(2, 'Evan', ...HEAD_EVENT), finn = await as(3, 'Finn', ...FOUNDER);
  const options = html => [...html.matchAll(/<option value="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(options((await head.get('/documents/new')).html), ['moderator']);
  assert.deepEqual(options((await finn.get('/documents/new')).html), ['all', 'moderator', 'event', 'support', 'marketplace', 'scam']);
  for (const audience of ['all', 'event', 'nope', '__proto__', '']) assert.match((await head.post('/documents/new', doc(audience, 'x'))).flash, /can’t write/);
  assert.equal(Number((await h.query('SELECT COUNT(*) n FROM staff_documents'))[0].n), 0);

  const mine = await write(head, 'moderator', 'Ban guide'), everyone = await write(finn, 'all', 'Handbook');
  assert.match((await head.post(`${mine}/edit`, { ...doc('event', 'Moved'), version: 1 })).flash, /can’t write/, 'can’t move it to a team they don’t run');
  for (const path of [mine, everyone]) for (const c of [path === mine ? other : head]) {
    assert.ok(!(await c.get(path)).html.includes(`${path}/edit`));
    assert.equal((await c.get(`${path}/edit`)).status, 404);
    assert.equal((await c.post(`${path}/edit`, { ...doc('event', 'Taken'), version: 1 })).status, 404);
    assert.equal((await c.post(`${path}/delete`)).status, 404);
  }
  for (const [n, name, rank] of [[4, 'Tris', 'TRIAL'], [5, 'Bea', 'BASE'], [6, 'Sam', 'SENIOR']]) {
    const c = await as(n, name, BASE, d('MODERATOR', rank));
    assert.ok(!(await c.get('/documents')).text.includes('Write a document'));
    assert.equal((await c.get('/documents/new')).status, 403);
    assert.equal((await c.post('/documents/new', doc('moderator', 'x'))).status, 403);
    assert.equal((await c.get(`${mine}/edit`)).status, 403);
    assert.equal((await c.post(`${mine}/delete`)).status, 403);
  }
  assert.equal((await head.post(`${mine}/delete`, {}, { csrf: false })).status, 403);
  assert.equal(Number((await h.query('SELECT COUNT(*) n FROM staff_documents'))[0].n), 2);
});

test('drafts stay with the people who can edit them, and editing, hiding and deleting work', async () => {
  const { as, h } = await world();
  const head = await as(1, 'Hedda', ...HEAD_MOD), mod = await as(2, 'Bea', BASE, d('MODERATOR', 'BASE'));
  assert.ok((await mod.get('/documents')).text.includes('No documents yet'));
  const path = await write(head, 'moderator', 'Ban guide', 'draft');
  assert.ok((await head.get('/documents')).text.includes('Draft'));
  assert.ok(!(await mod.get('/documents')).text.includes('Ban guide'));
  assert.equal((await mod.get(path)).status, 404);
  assert.match((await head.post(`${path}/edit`, { ...doc('moderator', 'Ban guide', 'publish', '# Steps\n\n1. **Check**\n2. <script>alert(1)</script>'), version: 1 })).flash, /Moderator can read it/);
  const page = await mod.get(path);
  assert.ok(page.html.includes('<h1>Steps</h1>') && page.html.includes('<strong>Check</strong>') && !page.html.includes('<script>alert'));
  assert.match((await head.post(`${path}/edit`, { ...doc('moderator', 'Ban guide', 'draft'), version: 2 })).flash, /draft/);
  assert.equal((await mod.get(path)).status, 404);
  assert.equal((await head.post(`${path}/delete`)).headers.get('location'), '/documents');
  assert.equal((await head.get(path)).status, 404);
  assert.deepEqual((await h.query("SELECT action FROM staff_audit_logs WHERE target_type='document' ORDER BY id")).map(r => r.action), ['document.create', 'document.edit', 'document.edit', 'document.delete']);
});

test('two people editing at once can’t silently overwrite each other', async () => {
  const { as } = await world();
  const head = await as(1, 'Hedda', ...HEAD_MOD), ada = await as(2, 'Ada', ...ADMIN);
  const path = await write(head, 'moderator', 'Ban guide');
  assert.equal((await ada.post(`${path}/edit`, { ...doc('moderator', 'Ban guide', 'publish', 'Text from Ada'), version: 1 })).status, 303);
  const late = await head.post(`${path}/edit`, { ...doc('moderator', 'Ban guide', 'publish', 'Text from Hedda'), version: 1 });
  assert.equal(late.status, 409);
  assert.ok(late.text.includes('Ada changed this document') && late.html.includes('Text from Hedda</textarea>') && late.html.includes('name="version" value="2"'));
  assert.ok((await head.get(path)).text.includes('Text from Ada'));
  assert.equal((await head.post(`${path}/edit`, { ...doc('moderator', 'Ban guide', 'publish', 'Text from Hedda'), version: 2 })).status, 303);
  assert.ok((await head.get(path)).text.includes('Text from Hedda'));
});
