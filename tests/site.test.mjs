import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), 'devlounge-'));
const invite = 'https://discord.gg/testinvite';
const env = { ...process.env, OUT_DIR: out, DISCORD_INVITE_URL: invite };
const read = f => readFileSync(join(out, f), 'utf8');
const pages = ['index.html', 'privacy.html', 'terms.html', 'scams.html', 'about.html', 'network-policy.html', '404.html'];
const hrefs = html => [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map(m => m[1]);

before(() => execFileSync('node', ['scripts/build.mjs', '--strict'], { cwd: root, env }));

test('homepage has every required headline', () => {
  const text = read('index.html').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const h of ['Find Roblox devs who fit your game.', 'Try a match', 'And the rest of the toolbox.', 'Your next big project starts here.'])
    assert.ok(text.includes(h), h);
});

test('the Studio scenes come first, then the rest of the toolbox', () => {
  const html = read('index.html'), studio = html.slice(html.indexOf('class="studio"'), html.indexOf('class="toolbox"'));
  const scenes = [...studio.matchAll(/<div class="scene[^"]*"[^>]*>.*?<h2>(.*?)<\/h2>/gs)].map(m => m[1]);
  assert.deepEqual(scenes, ['Skill Roles', 'Developer Portfolios', 'Try a match', 'Hiring Marketplace', 'DevLounge Network']);
  const tabs = [...studio.matchAll(/<button type="button" data-scene="(\d)"[^>]*>([^<]+\.bp)</g)];
  assert.equal(tabs.length, 5); // every scene has a tab, and a matching Explorer entry
  assert.equal([...studio.matchAll(/<nav class="explorer".*?<\/nav>/gs)][0][0].match(/data-scene=/g).length, 5);
  const names = [...html.slice(html.indexOf('class="toolbox"'), html.indexOf('class="final community"')).matchAll(/<article class="entry[^"]*">.*?<h3>(.*?)<\/h3>/gs)].map(m => m[1]);
  assert.deepEqual(names, ['Developer Showcase', 'Community Events', 'Trust &amp; Safety', 'DevLounge Shop']);
  for (const link of ['/marketplace/skill', '/portfolios', '/portfolios/matches', '/marketplace', '/network-policy']) assert.ok(studio.includes(`"${link}"`), link);
  assert.ok(studio.includes('id="network"'));
  assert.doesNotMatch(html, /class="num"|hero-kicker/); // no eyebrows or numbering above headings
});

test('the Studio page works without JavaScript and with reduced motion: scenes stack, fully drawn', () => {
  const css = read('landing.css'), js = read('landing.js');
  assert.match(css, /\.pin \.studio/); // pinning only happens under the pin class, which landing.js adds
  assert.doesNotMatch(read('index.html'), /class="[^"]*\bpin\b/);
  assert.doesNotMatch(read('index.html'), /\sstyle=/); // the site's security policy has no inline styles
  assert.match(js, /prefers-reduced-motion/); assert.match(js, /classList\.toggle\('pin'/);
  assert.match(css, /@property --t\{[^}]*initial-value:1/); // a scene with no JavaScript is complete, not empty
});

test('no unfilled placeholders or template tags', () => {
  for (const p of pages) assert.doesNotMatch(read(p), /\{\{|\[DISCORD_INVITE_URL\]|lorem ipsum|TODO/i, p);
});

test('every link goes somewhere real', () => {
  for (const p of pages) for (const href of hrefs(read(p))) {
    if (href.startsWith('https://') || href === '/signup' || href === '/history' || href.startsWith('/marketplace') || href.startsWith('/tickets') || href.startsWith('/portfolios')) continue; // rendered by the Worker
    const [path, hash] = href.split('#');
    const target = path === '' ? p : path === '/' ? 'index.html' : path === '/scams' ? 'scams.html' : path === '/about' ? 'about.html' : path === '/network-policy' ? 'network-policy.html' : path.slice(1);
    assert.ok(existsSync(join(out, target)), `${p}: ${href}`);
    if (hash) assert.match(read(target), new RegExp(`id="${hash}"`), `${p}: ${href}`);
  }
});

test('invite, marketplace and shop links are wired', () => {
  const all = hrefs(read('index.html'));
  assert.ok(all.filter(h => h === invite).length >= 5);
  assert.ok(all.includes('/marketplace'));
  assert.ok(all.includes('/shop.html'));
});

test('public pages expose no staff or management links', () => {
  for (const p of pages) for (const href of hrefs(read(p)))
    assert.doesNotMatch(href, /staff|admin|dashboard|manage|applications/i, `${p}: ${href}`);
});

test('every referenced asset exists', () => {
  const files = [...pages, 'styles.css'].map(read).join('\n');
  for (const [, f] of files.matchAll(/["'(]\/(assets\/[\w.-]+)/g)) assert.ok(existsSync(join(out, f)), f);
});

test('SEO and accessibility basics', () => {
  for (const p of pages) {
    const html = read(p);
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<title>[^<]{5,70}<\/title>/, p);
    assert.match(html, /name="description" content="[^"]{20,200}"/, p);
    assert.equal(html.match(/<h1\b/g)?.length, 1, `${p} needs one h1`);
    for (const [img] of html.matchAll(/<img\b[^>]*>/g)) assert.match(img, /\balt="/, img);
  }
  JSON.parse(read('index.html').match(/ld\+json">(.*?)<\/script>/)[1]);
  for (const p of ['/privacy.html', '/about', '/network-policy', '/marketplace/rules', '/marketplace/skill']) assert.ok(read('sitemap.xml').includes(`${p}</loc>`), p);
});

test('reduced motion is respected', () => {
  assert.match(read('styles.css'), /prefers-reduced-motion:reduce/);
  assert.match(read('app.js'), /prefers-reduced-motion/);
});

test('first-load assets stay small', () => {
  const bytes = ['index.html', 'styles.css', 'landing.css', 'landing.js', 'app.js', 'assets/font.woff2', 'assets/logo-winter.webp']
    .reduce((n, f) => n + statSync(join(out, f)).size, 0);
  assert.ok(bytes < 150_000, `${bytes} bytes`);
});

test('production build refuses a missing or bogus invite', () => {
  for (const bad of ['[DISCORD_INVITE_URL]', 'https://evil.example/x', 'javascript:alert(1)']) {
    const r = spawnSync('node', ['scripts/build.mjs', '--strict'], { cwd: root, env: { ...env, OUT_DIR: join(out, 'bad'), DISCORD_INVITE_URL: bad } });
    assert.notEqual(r.status, 0, bad);
  }
});

test('the match demo on the homepage uses the real skills and rules', async () => {
  const html = read('index.html'), skills = readFileSync(join(root, 'config/marketplace-roles.ts'), 'utf8').matchAll(/slug: "[^"]+", label: "([^"]+)"/g);
  const want = [...skills].map(m => m[1]).sort();
  for (const id of ['try-me', 'try-need']) assert.deepEqual([...html.match(new RegExp(`id="${id}">(.*?)</select>`))[1].matchAll(/<option[^>]*>([^<]+)/g)].map(m => m[1]).sort(), want);
  const { LIMITS } = await import('../src/worker/marketplace-data.mjs');
  assert.ok(html.includes(`Send ${LIMITS.examples[0]} to ${LIMITS.examples[1]} examples`));
});
