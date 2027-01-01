// Real-browser checks: layout, console errors, menu, reveals, reduced motion.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const port = 4317, base = `http://localhost:${port}`;
const server = spawn('node', ['scripts/serve.mjs'], { env: { ...process.env, PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(r => server.stdout.once('data', r));
const browser = await chromium.launch();
mkdirSync('screenshots', { recursive: true });
try {
  for (const [name, width, height] of [['desktop', 1440, 900], ['tablet', 820, 1180], ['mobile', 390, 844], ['small', 320, 640]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on('console', m => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
    await page.route('**/api/online', r => r.fulfill({ json: { online: 109, members: 1112 } })); // the Worker isn't running here
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);

    const join = await page.locator('.hero .btn').first().boundingBox();
    assert.ok(join.y + join.height <= height, `${name}: Join button is below the fold`);
    await page.screenshot({ path: `screenshots/${name}-hero.png` });

    assert.ok(await page.locator('[data-verify]').isHidden(), `${name}: nothing covers the first screen`);
    await page.selectOption('#try-me', 'UI Designer');
    await page.selectOption('#try-need', 'VFX Designer');
    assert.match(await page.locator('.why').innerText(), /what you need: VFX Designer[^]*what they need: UI Designer/);
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.piece')].every(el => el.scrollWidth <= el.clientWidth)), `${name}: the match demo is cut off`);
    assert.equal(await page.locator('[data-say="me"]').innerText(), 'I make the buttons.');
    assert.equal(await page.locator('[data-say="need"]').innerText(), 'I make it explode.');
    for (let y = 0; y < await page.evaluate(() => document.body.scrollHeight); y += height / 2) {
      await page.evaluate(v => window.scrollTo({ top: v, behavior: 'instant' }), y);
      await page.waitForTimeout(90);
    }
    await page.waitForTimeout(900);
    assert.ok(await page.locator('[data-verify]').isVisible(), `${name}: verify bar shows further down`);
    assert.equal(await page.locator('.reveal:not(.in)').count(), 0, `${name}: hidden content left`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${name}: horizontal overflow`);
    const clipped = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,p,a.btn,.only a,.flow span')]
      .filter(el => !el.closest('.nav nav') && el.offsetParent)
      .filter(el => { const r = el.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; })
      .map(el => el.textContent.trim().slice(0, 40)));
    assert.deepEqual(clipped, [], `${name}: clipped text`);
    assert.equal(await page.locator('[data-online]').innerText(), '109 online');
    assert.equal(await page.locator('[data-members]').innerText(), '1,112 members');
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.live-top,.live-foot')].every(el => el.scrollWidth <= el.clientWidth)), `${name}: the online box is cut off`);
    if (width > 860) {
      const face = page.locator('.crowd .pal').first(), moves = [];
      await face.scrollIntoViewIfNeeded();
      const spot = await face.boundingBox();
      await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height - 6); // the lower edge: the picture lifts off this point
      for (let i = 0; i < 8; i++) { await page.waitForTimeout(60); moves.push(await face.evaluate(el => el.matches(':hover'))); }
      assert.ok(moves.every(Boolean), `${name}: hovering a picture flickers`);
    }
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.pal')].every(el => { const c = getComputedStyle(el, '::before'); return Math.abs(parseFloat(c.width) - parseFloat(c.height)) < 1; })), `${name}: a staff picture isn't round`);
    await page.locator('.crowd .pal').nth(1).click();
    assert.ok(await page.locator('[data-poke]').isVisible(), `${name}: a poked staff member answers`);
    await page.locator('.community').screenshot({ path: `screenshots/${name}-live.png` });
    await page.screenshot({ path: `screenshots/${name}-full.png`, fullPage: true });

    if (width <= 860) {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.click('.burger');
      assert.ok(await page.locator('#menu').isVisible());
      await page.keyboard.press('Escape');
      assert.ok(await page.locator('#menu').isHidden());
    }
    assert.deepEqual(errors, [], `${name}: console errors`);
    await page.close();
    console.log(`ok ${name}`);
  }

  const calm = await browser.newPage({ reducedMotion: 'reduce' });
  await calm.goto(base);
  assert.equal(await calm.locator('.features .huge').evaluate(el => getComputedStyle(el).opacity), '1');
  assert.equal(await calm.locator('.ribbon-hero').evaluate(el => getComputedStyle(el).animationName), 'none');
  console.log('ok reduced motion');

  const noJs = await (await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })).newPage();
  await noJs.goto(base);
  assert.ok(await noJs.locator('[data-online]').isHidden(), 'no empty count');
  assert.equal(await noJs.locator('.final .colossal').evaluate(el => getComputedStyle(el).opacity), '1');
  const cut = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await cut.route('**/app.js', route => route.abort());
  await cut.goto(await noJs.evaluate(() => location.href), { waitUntil: 'load' });
  await cut.waitForTimeout(900);
  assert.equal(await cut.evaluate(() => [...document.querySelectorAll('.reveal')].filter(el => getComputedStyle(el).opacity !== '1').length), 0, 'everything shows when app.js fails to load');
  assert.ok(await noJs.locator('#menu a').first().isVisible());
  console.log('ok without JavaScript');
} finally {
  await browser.close();
  server.kill();
}
