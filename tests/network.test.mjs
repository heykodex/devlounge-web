// The Network Tree: which servers are connected, from the DevLounge Network bot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNetwork } from '../src/worker/network.mjs';
import { setup } from './harness.mjs';

const HOME = '900000000000000001', icon = 'b'.repeat(32);
function world(list) {
  let now = 1_800_000_000; const w = { list, asked: 0, home: 1124, pass: s => { now += s; } }, network = createNetwork();
  const ctx = { now: () => now, config: { guildId: HOME, networkUrl: 'https://network.example' },
    discord: { getCounts: async () => { if (w.home == null) throw new Error('down'); return { approximate_member_count: w.home }; } },
    fetch: async url => { assert.equal(url, 'https://network.example/servers'); w.asked++; return w.list ? Response.json({ servers: w.list }) : new Response('no', { status: 503 }); } };
  w.ctx = ctx; w.get = async () => (await network(ctx)).json();
  return w;
}

test('the tree has the connected servers, biggest first, without DevLounge as a branch or any IDs', async () => {
  const w = world([{ id: HOME, name: 'DevLounge', icon, members: 1100 }, { id: '100000000000000002', name: 'Small', icon: '../x', members: 40 }, { id: '100000000000000003', name: '<b>Big</b>', icon, members: 900, invite: 'big-1' }, { id: '100000000000000005', name: 'Spark', icon, members: 5000, invite: 'a"b', soon: true }, { id: '100000000000000004', name: 'Broken', members: 'many' }]);
  const first = await w.get();
  assert.deepEqual(first, { members: 1124, servers: [{ name: '<b>Big</b>', members: 900, icon: `https://cdn.discordapp.com/icons/100000000000000003/${icon}.webp?size=128`, invite: 'https://discord.gg/big-1', soon: false }, { name: 'Small', members: 40, icon: null, invite: null, soon: false },
    { name: 'Spark', members: 5000, icon: `https://cdn.discordapp.com/icons/100000000000000005/${icon}.webp?size=128`, invite: null, soon: true }] });
  for (let i = 0; i < 30; i++) await w.get();
  assert.equal(w.asked, 1, 'one request every five minutes');
});

test('when the bot doesn’t answer, the last list stays for a day, and DevLounge always shows', async () => {
  const w = world([{ id: '100000000000000002', name: 'Small', icon, members: 40 }]);
  await w.get(); w.list = null; w.pass(301);
  assert.equal((await w.get()).servers.length, 1);
  w.pass(86_400);
  assert.deepEqual(await w.get(), { members: 1124, servers: [] });
  w.home = null; w.pass(90_000);
  assert.deepEqual(await w.get(), { members: null, servers: [] });
});

test('/api/network works without the Network’s address, and never touches the database', async () => {
  const t = await setup(), res = await t.request('/api/network');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { members: 1112, servers: [] });
  assert.equal(Number((await t.query('SELECT COUNT(*) AS n FROM rate_limits'))[0].n), 0);
});
