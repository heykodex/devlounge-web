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
  const text = read('index.html').replace(/<span class="fi">(.*?)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const h of ['Find Roblox devs who fit your game.', 'Try a match', 'More than a Discord server.', 'And the rest of the toolbox.',
    'Your next big project starts here.'])
    assert.ok(text.includes(h), h);
});

test('what only DevLounge has comes first, then the rest', () => {
  const html = read('index.html'), start = html.indexOf('id="features"'), end = html.indexOf('class="final community"');
  const names = [...html.slice(start, end).matchAll(/<article class="f [^"]*"[^>]*>.*?<h3>(.*?)<\/h3>/gs)].map(m => m[1]);
  assert.deepEqual(names, ['Skill Roles', 'Developer Portfolios', 'Hiring Marketplace', 'DevLounge Network', 'Developer Showcase', 'Community Events', 'Trust &amp; Safety', 'DevLounge Shop']);
  const facts = html.slice(html.indexOf('class="only"'), start);
  for (const link of ['/portfolios/matches', '/marketplace/skill', '/marketplace', '#network']) assert.ok(facts.includes(`href="${link}"`), link);
  assert.doesNotMatch(html, /class="num"|hero-kicker/); // no eyebrows or numbering above headings
});

test('the brick people: every skill in the match demo has a colour, a hat and something to say', () => {
  const html = read('index.html'), css = read('styles.css'), js = read('app.js');
  for (const [, skill] of html.match(/<select id="try-me">.*?<\/select>/s)[0].matchAll(/<option[^>]*>([^<]+)/g)) {
    const kind = skill.split(' ')[0].toLowerCase();
    assert.ok(html.includes(`id="h-${kind}"`), `${skill} has a hat`);
    assert.match(js, new RegExp(`${kind}: '`), `${skill} says something`);
    if (kind !== 'scripter') assert.match(css, new RegExp(`\\.${kind}\\{--c:`), `${skill} has a colour`);
  }
  for (const [, id] of html.matchAll(/<use[^>]* href="#([^"]+)"/g)) assert.ok(html.includes(`<g id="${id}"`), id);
  assert.doesNotMatch(html, /\sstyle=/); // the site's security policy has no inline styles
  for (const [svg] of html.matchAll(/<svg class="bit[^>]*>/g)) assert.ok(svg.includes('aria-hidden="true"'));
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
  const bytes = ['index.html', 'styles.css', 'app.js', 'assets/font.woff2', 'assets/logo.webp', 'assets/strip-code.webp', 'assets/strip-build.webp']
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
