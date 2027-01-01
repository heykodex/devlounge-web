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
    // Scrolling drives the Studio: each scene takes over in turn, and the window always fits the screen.
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('pin')), `${name}: the Studio should be pinned`);
    const pos = await page.evaluate(() => { const st = document.querySelector('.studio'); return { top: st.getBoundingClientRect().top + scrollY, span: st.offsetHeight - innerHeight }; });
    for (const [i, label] of ['Skill Roles', 'Developer Portfolios', 'Try a match', 'Hiring Marketplace', 'DevLounge Network'].entries()) {
      await page.evaluate(y => window.scrollTo({ top: y, behavior: 'instant' }), pos.top + pos.span * ((i + 0.85) / 5));
      await page.waitForTimeout(550);
      assert.equal(await page.locator('.scene.on .note h2').innerText(), label, `${name}: scene ${i}`);
      assert.equal(await page.locator('.scene.on').evaluate(el => getComputedStyle(el).getPropertyValue('--t').trim()), '1', `${name}: scene ${i} is fully drawn`);
      const win = await page.locator('.win').boundingBox();
      assert.ok(win.y >= 0 && win.y + win.height <= height + 1, `${name}: the Studio window fits the screen (scene ${i})`);
      assert.ok(await page.locator('.scene.on .note').isVisible(), `${name}: the patch notes are visible`);
      assert.equal(await page.locator('.scene:not(.on) .note').first().isVisible(), false, `${name}: other scenes are hidden`);
      if (i === 2) {
        await page.selectOption('#try-me', 'UI Designer');
        await page.selectOption('#try-need', 'VFX Designer');
        assert.match(await page.locator('.why').innerText(), /what you need: VFX Designer[^]*what they need: UI Designer/);
        assert.ok(await page.evaluate(() => [...document.querySelectorAll('.piece')].every(el => el.scrollWidth <= el.clientWidth)), `${name}: the match demo is cut off`);
        assert.equal(await page.locator('[data-piece-me]').textContent(), 'UI Designer', `${name}: the drawn pieces follow the choice`);
      }
    }
    if (width > 860) {
      await page.locator('.explorer [data-scene="1"]').click(); await page.waitForTimeout(1600);
      assert.equal(await page.locator('.scene.on .note h2').innerText(), 'Developer Portfolios', `${name}: Explorer jumps to a scene`);
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));

    for (let y = 0; y < await page.evaluate(() => document.body.scrollHeight); y += height / 2) {
      await page.evaluate(v => window.scrollTo({ top: v, behavior: 'instant' }), y);
      await page.waitForTimeout(90);
    }
    await page.waitForTimeout(900);
    assert.ok(await page.locator('[data-verify]').isVisible(), `${name}: verify bar shows further down`);
    assert.equal(await page.locator('.reveal:not(.in)').count(), 0, `${name}: hidden content left`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${name}: horizontal overflow`);
    const clipped = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,p,a.btn,.note li,.flow span')]
      .filter(el => !el.closest('.nav nav') && el.offsetParent)
      .filter(el => { const r = el.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; })
      .map(el => el.textContent.trim().slice(0, 40)));
    assert.deepEqual(clipped, [], `${name}: clipped text`);
    assert.equal(await page.locator('[data-online]').innerText(), '109 online');
    assert.equal(await page.locator('[data-members]').innerText(), '1,112 members');
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.live-top,.live-foot')].every(el => el.scrollWidth <= el.clientWidth)), `${name}: the online box is cut off`);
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
  assert.equal(await calm.locator('.toolbox .huge').evaluate(el => getComputedStyle(el).opacity), '1');
  assert.equal(await calm.locator('.hero-art').evaluate(el => getComputedStyle(el).animationName), 'none');
  assert.equal(await calm.evaluate(() => document.documentElement.classList.contains('pin')), false, 'reduced motion: the scenes stack instead of pinning');
  assert.equal(await calm.locator('.scene').evaluateAll(els => els.every(el => getComputedStyle(el).getPropertyValue('--t').trim() === '1' || !el.style.getPropertyValue('--t'))), true);
  assert.ok(await calm.locator('.scene').last().locator('.note').isVisible(), 'reduced motion: every scene is readable');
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
