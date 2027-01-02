// The mascot: a bit of fun on friendly pages. Never on the homepage (that has the real staff), and never next to a punishment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { setup } from './harness.mjs';

const count = html => html.split('class="mascot"').length - 1;

test('every mascot picture is there and small, and its size on the page is right', () => {
  const used = new Set();
  for (const f of readdirSync('src/pages')) {
    const html = readFileSync(`src/pages/${f}`, 'utf8');
    assert.equal(count(html), f === 'index.html' ? 0 : 1, f);
    for (const [, name] of html.matchAll(/mascot-(\w+)\.webp/g)) used.add(name);
  }
  for (const [, name] of readFileSync('src/worker/web.mjs', 'utf8').matchAll(/(\w+): \[\d+, \d+\]/g)) used.add(name);
  assert.deepEqual(readdirSync('src/assets').filter(f => f.startsWith('mascot-')).sort(), [...used].map(n => `mascot-${n}.webp`).sort());
  for (const n of used) assert.ok(statSync(`src/assets/mascot-${n}.webp`).size.valueOf() > 5000 && statSync(`src/assets/mascot-${n}.webp`).size < 30_000, n);
});

test('the Worker\'s friendly pages show the mascot once', async () => {
  const t = await setup();
  for (const path of ['/portfolios', '/tickets', '/marketplace', '/marketplace/skill', '/signup', '/marketplace/99999']) {
    const html = await (await t.request(path)).text();
    assert.equal(count(html), 1, path);
    assert.match(html, /class="mascot" src="\/assets\/mascot-\w+\.webp" width="\d+" height="\d+" alt=""/);
  }
});

test('the art on the sides is small, and only loads on wide screens', () => {
  const css = readFileSync('src/styles.css', 'utf8'), wide = css.slice(css.lastIndexOf('@media(min-width:1100px)'));
  for (const side of ['left', 'right']) {
    assert.ok(statSync(`src/assets/side-${side}.webp`).size < 150_000, side);
    assert.equal(css.split(`side-${side}.webp`).length, 2); assert.ok(wide.includes(`side-${side}.webp`));
  }
});
