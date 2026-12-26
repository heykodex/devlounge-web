import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './harness.mjs';
import { DONATIONS_CHANNEL_ID } from '../config/donations.ts';

const KEY = 'test-donation-key';
const gift = { id: 'receipt-1', userId: 12345, name: 'Dex_*Dev*', amount: 40, total: 1040, rank: 'Donator 1K' };
const send = (h, body, key = KEY) => h.request('/api/donations', { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { 'x-donation-key': key } : {}) }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const posts = h => h.discord.did('POST', new RegExp(`^/channels/${DONATIONS_CHANNEL_ID}/messages$`));

test('a donation from the game is posted once, with its details and no pings', async () => {
  const h = await setup({ env: { DONATION_KEY: KEY } });
  assert.equal((await send(h, gift)).status, 200);
  await send(h, gift);
  const [a, b] = posts(h).map(c => c.body), e = a.embeds[0];
  assert.match(e.description, /40 Robux/); assert.ok(e.description.includes('Dex\\_\\*Dev\\*'));
  assert.deepEqual(e.fields.map(f => f.value), ['1,040 Robux', 'Donator 1K', '[View](https://www.roblox.com/users/12345/profile)']);
  assert.deepEqual(a.allowed_mentions, { parse: [] });
  assert.ok(a.enforce_nonce && a.nonce.length <= 25); assert.equal(a.nonce, b.nonce);
});

test('without the right key, or with bad details, nothing is posted', async () => {
  const h = await setup({ env: { DONATION_KEY: KEY } });
  assert.equal((await send(h, gift, null)).status, 401);
  assert.equal((await send(h, gift, 'guess')).status, 401);
  for (const bad of ['nope', 'null', { ...gift, amount: 0 }, { ...gift, amount: 1.5 }, { ...gift, total: 1 }, { ...gift, name: '' }, { ...gift, userId: '1' }, { ...gift, id: undefined }]) assert.equal((await send(h, bad)).status, 400);
  assert.equal((await h.request('/api/donations')).status, 404);
  assert.equal(posts(h).length, 0);
});

test('the game is told when the key isn’t set up or Discord refuses', async () => {
  assert.equal((await send(await setup(), gift)).status, 503);
  const h = await setup({ env: { DONATION_KEY: KEY } });
  h.discord.failures.set(`POST /channels/${DONATIONS_CHANNEL_ID}`, { status: 403, code: 50001 });
  const res = await send(h, gift);
  assert.equal(res.status, 502); assert.match((await res.json()).error, /50001/);
});
