import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { world, d, BASE, R, flashOf } from './dash-harness.mjs';
import { STAFF, PNG, USERS } from './harness.mjs';

const ENV = { BOT_API_URL: 'https://bot.test', STAFF_API_SECRET: 'dash-secret' };
const TRIAL = [BASE, d('MODERATOR', 'TRIAL')], SENIOR = [BASE, d('MODERATOR', 'SENIOR')], HEAD = [BASE, d('MODERATOR', 'HEAD')];
const ADMIN = [BASE, R.access.ADMINISTRATOR], EVENT = [BASE, d('EVENT_ORGANIZER', 'BASE')];
const TROLL = USERS.troll[0];

const form = fields => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };

test('Commands: the forms, and who gets them', async () => {
  const { as } = await world(ENV);
  const tris = await as(1, 'Tris', ...TRIAL), ada = await as(2, 'Ada', ...ADMIN), eve = await as(3, 'Eve', ...EVENT);
  for (const tab of ['warn', 'mute', 'ban', 'note', 'edit', 'edit-note', 'timeline']) assert.equal((await tris.get(`/mod/commands?tab=${tab}`)).status, 200, tab);
  const page = await tris.get('/mod/commands?tab=mute');
  assert.ok(page.html.includes('action="/mod/commands/mute"') && page.html.includes('enctype="multipart/form-data"') && page.html.includes('name="images"'));
  const view = await ada.get('/mod/commands');
  assert.ok(view.text.includes("can view moderation but can't issue it") && !view.html.includes('action="/mod/commands/warn"'), 'administrators can look but not issue without a Moderator rank');
  assert.equal((await ada.post('/mod/commands/warn', form({ user: TROLL, reason: 'x' }))).status, 403);
  assert.equal((await eve.get('/mod/commands')).status, 403);
  assert.equal((await eve.get('/mod/modlogs')).status, 403);
  const unconnected = await (await world()).as(1, 'Tris', ...TRIAL);
  assert.ok((await unconnected.get('/mod/commands')).text.includes('BOT_API_URL'), 'says exactly what to configure');
});

test('a warning is sent to LoungeBot, signed, with the right rank and evidence', async () => {
  const { as, h } = await world(ENV);
  const sam = await as(1, 'Sam', ...SENIOR);
  const f = form({ user: TROLL, reason: 'Spamming invites', evidence_links: 'https://example.com/a\n\nhttps://example.com/b ' });
  f.append('images', new File([PNG], 'proof.png', { type: 'image/png' }));
  const res = await sam.post('/mod/commands/warn', f);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), `/modlogs/${'a'.repeat(32)}`);
  assert.equal(flashOf(res), 'Warning issued.');
  const [call] = h.discord.botCalls;
  assert.equal(call.path, '/internal/staff-action');
  assert.equal(call.signature, createHmac('sha256', 'dash-secret').update(`${call.timestamp}.${call.raw}`).digest('hex'));
  assert.equal(Number(call.timestamp), h.now());
  assert.deepEqual(call.body.actor, { id: sam.id, username: 'Sam', rank: 'senior' });
  assert.equal(call.body.kind, 'warn'); assert.equal(call.body.userId, TROLL); assert.equal(call.body.reason, 'Spamming invites');
  assert.deepEqual(call.body.evidenceLinks, ['https://example.com/a', 'https://example.com/b']);
  assert.deepEqual(call.body.images, [{ filename: 'proof.png', data: PNG.toString('base64') }]);
  assert.equal((await h.query("SELECT action FROM staff_audit_logs"))[0].action, 'mod.warn');
});

test('ranks map to the bot, bans default to permanent, and mutes need a length', async () => {
  const { as, h } = await world(ENV);
  const [tris, hedda] = [await as(1, 'Tris', ...TRIAL), await as(2, 'Hedda', ...HEAD)];
  await tris.post('/mod/commands/mute', form({ user: TROLL, reason: 'r', duration: '2h', evidence_links: 'https://example.com/x' }));
  await hedda.post('/mod/commands/ban', form({ user: TROLL, reason: 'r', duration: '', evidence_links: 'https://example.com/x' }));
  assert.deepEqual(h.discord.botCalls.map(c => [c.body.kind, c.body.actor.rank, c.body.duration]), [['mute', 'moderator', '2h'], ['ban', 'head', 'perm']]);
  const before = h.discord.botCalls.length;
  assert.equal(flashOf(await tris.post('/mod/commands/mute', form({ user: TROLL, reason: 'r', duration: '' }))), 'Duration is required.');
  assert.equal(flashOf(await tris.post('/mod/commands/warn', form({ user: 'nope', reason: 'r' }))), 'Enter a Discord user ID (numbers only).');
  assert.equal(flashOf(await tris.post('/mod/commands/warn', form({ user: TROLL, reason: ' ' }))), 'Reason is required.');
  assert.equal(h.discord.botCalls.length, before, 'bad input never reaches the bot');
  assert.equal((await tris.post('/mod/commands/warn', form({ user: TROLL, reason: 'r' }), { csrf: false })).status, 403);
});

test('the bot’s refusals and outages are explained, and nothing is recorded as done', async () => {
  const { as, h } = await world(ENV);
  const sam = await as(1, 'Sam', ...SENIOR);
  const warn = () => sam.post('/mod/commands/warn', form({ user: TROLL, reason: 'r', evidence_links: 'https://example.com/x' }));
  h.discord.botReply = () => Response.json({ ok: false, error: 'You can’t warn yourself.' }, { status: 422 });
  assert.equal(flashOf(await warn()), 'You can’t warn yourself.');
  h.discord.botReply = () => new Response('nope', { status: 401 });
  assert.equal(flashOf(await warn()), 'LoungeBot didn’t accept that request. Nothing was changed.');
  h.discord.botReply = () => { throw new Error('connection refused'); };
  assert.equal(flashOf(await warn()), 'LoungeBot couldn’t be reached. Nothing was changed. Try again in a moment.');
  assert.equal((await h.query('SELECT COUNT(*) n FROM staff_audit_logs'))[0].n, 0);
  const off = await (await world()).as(1, 'Sam', ...SENIOR);
  assert.match(flashOf(await off.post('/mod/commands/warn', form({ user: TROLL, reason: 'r' }))), /BOT_API_URL and STAFF_API_SECRET/);
});

test('edit, note and edit-note use the record’s own details', async () => {
  const { as, h } = await world(ENV);
  const sam = await as(1, 'Sam', ...SENIOR);
  const { id } = await h.seed({ action: 'mute', duration: 3600 });
  h.discord.botReply = () => Response.json({ ok: true, modlogId: id });
  const res = await sam.post('/mod/commands/edit', form({ modlog: `https://devlounge.cc/modlogs/${id}`, reason: 'Better reason', revoke: 'on', remove_evidence: '1', edit_reason: 'typo' }));
  assert.equal(res.headers.get('location'), `/modlogs/${id}`);
  const edit = h.discord.botCalls[0].body;
  assert.deepEqual([edit.kind, edit.action, edit.modlogId, edit.reason, edit.revoke, edit.removeEvidence, edit.editReason], ['edit', 'mute', id, 'Better reason', true, '1', 'typo']);
  assert.equal(flashOf(await sam.post('/mod/commands/edit', form({ modlog: 'f'.repeat(32) }))), 'No modlog found with that ID.');
  assert.equal(flashOf(await sam.post('/mod/commands/edit', form({ modlog: 'nonsense' }))), 'That isn’t a modlog ID. Paste the ID or the modlog link.');

  h.discord.botReply = () => Response.json({ ok: true, noteId: 'x' });
  const onUser = await sam.post('/mod/commands/note', form({ target: TROLL, text: 'Seen in two raids' }));
  assert.equal(onUser.headers.get('location'), `/mod/modlogs?user=${TROLL}`);
  assert.deepEqual([h.discord.botCalls.at(-1).body.userId, h.discord.botCalls.at(-1).body.modlogId], [TROLL, undefined]);
  const onRecord = await sam.post('/mod/commands/note', form({ target: id, text: 'Appealed in DMs', return: `/modlogs/${id}` }));
  assert.equal(onRecord.headers.get('location'), `/modlogs/${id}`);
  assert.equal(h.discord.botCalls.at(-1).body.modlogId, id);
  await sam.post('/mod/commands/edit-note', form({ note_id: 'b'.repeat(32), text: 'Clearer wording' }));
  assert.deepEqual([h.discord.botCalls.at(-1).body.kind, h.discord.botCalls.at(-1).body.noteId], ['edit-note', 'b'.repeat(32)]);
});

test('Modlogs: recent records, search, and a member’s history', async () => {
  const { as, h } = await world(ENV);
  const tris = await as(1, 'Tris', ...TRIAL);
  assert.ok((await tris.get('/mod/modlogs')).text.includes('No modlogs yet'));
  const a = await h.seed({ target: 'troll', reason: 'Spamming invite links', issuedAt: h.now() - 300 });
  const b = await h.seed({ target: 'other', action: 'ban', reason: 'Raid', issuedAt: h.now() - 200 });
  const c = await h.seed({ target: 'troll', action: 'mute', duration: 3600, reason: 'Again', issuedAt: h.now() - 100, status: 'revoked' });
  const link = r => `href="/modlogs/${r.id}"`, has = (html, r) => html.includes(link(r));
  const all = await tris.get('/mod/modlogs');
  assert.ok(all.html.indexOf(link(c)) < all.html.indexOf(link(b)) && all.html.indexOf(link(b)) < all.html.indexOf(link(a)), 'newest first');
  for (const t of ['troll', 'Spamming invite links', 'Warning', 'Ban', 'Mute', 'Lifted', USERS.troll[0], `/modlogs/${a.id}`]) assert.ok(all.html.includes(t) || all.text.includes(t), t);
  const found = async q => (await tris.get(`/mod/modlogs?q=${encodeURIComponent(q)}`)).html;
  assert.ok(has(await found('oth'), b) && !has(await found('oth'), a), 'by username');
  assert.ok(has(await found(USERS.other[0]), b) && !has(await found(USERS.other[0]), a), 'by user id');
  assert.ok(has(await found(`https://devlounge.cc/modlogs/${a.id}`), a) && !has(await found(a.id), b), 'by modlog id or link');
  assert.ok((await found('%')).includes('No modlogs match'), 'wildcards are text');
  assert.ok((await found("'; DROP TABLE moderation_records;--")).includes('No modlogs match'));
  const history = await tris.get(`/mod/modlogs?user=${USERS.troll[0]}`);
  assert.ok(history.text.includes('History for troll') && has(history.html, c) && has(history.html, a) && !has(history.html, b));
  for (let i = 0; i < 22; i++) await h.seed({ target: 'other', issuedAt: h.now() - 1000 - i });
  const p1 = await tris.get('/mod/modlogs'), p2 = await tris.get('/mod/modlogs?page=2');
  assert.ok(p1.html.includes('page=2') && !p1.html.includes('page=0') && p2.html.includes('page=1'));
});

test('the staff modlog page shows everything, with a timeline in order', async () => {
  const { as, h } = await world(ENV);
  const tris = await as(1, 'Tris', ...TRIAL), eve = await as(2, 'Eve', ...EVENT);
  const t0 = h.now() - 10000;
  const rec = await h.seed({ action: 'mute', duration: 3600, reason: 'Edited reason', issuedAt: t0, evidence: ['link', 'image'], removed: ['link'], note: 'Looks like an alt',
    edits: [{ changes: { reason: { from: 'Original reason', to: 'Edited reason' }, duration_seconds: { from: 1800, to: 3600 } }, reason: 'clarity' }] });
  const page = await tris.get(`/modlogs/${rec.id}`);
  assert.equal(page.status, 200);
  for (const t of ['Original reason', 'Edited reason', 'Mute', 'mira', 'Looks like an alt', 'clarity', 'Evidence #1', 'Evidence #3 removed', 'https://example.com/proof', `https://devlounge.cc/modlogs/${rec.id}`, 'duration seconds: 1800 → 3600'])
    assert.ok(page.text.includes(t), t);
  assert.ok(page.html.includes(`/modlogs/${rec.id}/evidence/${rec.evidence[1]}`) && page.html.includes('id="timeline"'));
  const times = [...page.html.matchAll(/class="when">([^<]+)</g)].map(m => Date.parse(m[1].replace(' UTC', '')));
  assert.deepEqual(times, [...times].sort((x, y) => x - y), 'timeline runs oldest to newest');
  // The image is served to staff, and only to staff.
  const img = await tris.get(`/modlogs/${rec.id}/evidence/${rec.evidence[1]}`);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.match(img.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await eve.get(`/modlogs/${rec.id}`)).status, 403);
  assert.equal((await eve.get(`/modlogs/${rec.id}/evidence/${rec.evidence[1]}`)).status, 403);
  assert.notEqual((await h.request(`${STAFF}/modlogs/${rec.id}/evidence/${rec.evidence[1]}`)).headers.get('content-type'), 'image/png', 'anonymous visitors get the login page, not the image');
  assert.ok(!(await (await h.request(`${STAFF}/modlogs/${rec.id}`)).text()).includes('Original reason'));
  assert.equal((await tris.get(`/modlogs/${'0'.repeat(32)}`)).status, 404);
  assert.equal((await tris.get('/modlogs/not-an-id')).status, 404);
  // The timeline command goes straight to the same page.
  assert.equal((await tris.get(`/mod/timeline?id=${rec.id}`, { redirect: 'manual' })).headers.get('location'), `/modlogs/${rec.id}#timeline`);
  assert.equal(flashOf(await tris.get('/mod/timeline?id=zzz')), 'That isn’t a modlog ID. Paste the ID or the modlog link.');
});

test('Appeals is an honest placeholder', async () => {
  const { as } = await world(ENV);
  const tris = await as(1, 'Tris', ...TRIAL);
  for (const type of ['ban', 'mute', 'warn']) {
    const p = await tris.get(`/mod/appeals?type=${type}`);
    assert.ok(p.text.includes('Hmm... seems like you encountered a broken bridge.'));
    assert.ok(p.text.includes("If you're this, this means you probably clicked on something that isn't built yet. This page might be coming soon!"));
    assert.ok(!p.html.includes('<table'), 'no invented appeals');
  }
  assert.ok((await tris.get('/mod/appeals')).text.includes('Ban appeals') && (await tris.get('/mod/appeals')).text.includes('Warning appeals'));
});
