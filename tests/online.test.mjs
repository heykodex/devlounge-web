// The live count on the front page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './harness.mjs';

test('the online count is two numbers, asks Discord once a minute and never touches the database', async () => {
  const t = await setup(), asked = () => t.discord.did('GET', /^\/guilds\/\d+$/).length;
  const first = await t.request('/api/online');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'public, max-age=60');
  assert.deepEqual(await first.json(), { online: 109, members: 1112 }, 'nothing else about the server or its members');
  t.discord.counts = { approximate_presence_count: 120, approximate_member_count: 1113 };
  for (let i = 0; i < 80; i++) assert.equal((await (await t.request('/api/online')).json()).online, 109);
  assert.equal(asked(), 1);
  assert.equal(Number((await t.query('SELECT COUNT(*) AS n FROM rate_limits'))[0].n), 0);
  t.advance(61);
  assert.deepEqual(await (await t.request('/api/online')).json(), { online: 120, members: 1113 });
  assert.equal(asked(), 2);
});

test('when Discord doesn’t answer, the last count stays for 15 minutes and then goes away', async () => {
  const t = await setup();
  await t.request('/api/online');
  t.discord.failures.set('GET /guilds/', { status: 403, code: 50001 });
  t.advance(600);
  assert.equal((await t.request('/api/online')).status, 200);
  t.advance(600);
  const gone = await t.request('/api/online');
  assert.equal(gone.status, 503);
  assert.equal(gone.headers.get('cache-control'), 'no-store');
  t.discord.failures.clear();
  t.advance(61);
  assert.equal((await t.request('/api/online')).status, 200);
});
