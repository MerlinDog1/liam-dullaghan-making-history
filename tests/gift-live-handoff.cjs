// Follow the local mocked signup gift link into the ACTUAL hosted test-pressing
// player. Both signup and listener lookup are intercepted: zero real list writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const base = process.env.PLAYER_BASE || 'http://127.0.0.1:4397';
const output = process.env.QA_OUTPUT || 'test-output/launch';
const token = '11111111-2222-4333-8444-555555555555';
const calls = [];
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', headless: true,
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await context.route('https://*.supabase.co/**', route => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      calls.push(name);
      const reply = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
      if (name === 'vinyl_interest_count') return reply(6);
      if (name === 'register_vinyl_interest_v2') {
        assert.equal(route.request().postDataJSON().p_email, 'cody-test-gift@example.invalid');
        return reply({ total: 7, number: 7, token, existing: false });
      }
      assert.equal(name, 'test_pressing_lookup', 'Only known mocked RPCs');
      assert.equal(route.request().postDataJSON().p_token, token);
      return reply({ kind: 'listener', number: 7 });
    });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base + '/#vinyl');
    await page.locator('#email').fill('cody-test-gift@example.invalid');
    await page.locator('button[type="submit"]').click();
    await page.locator('#pressing-gift').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#pressing-play').getAttribute('href'), 'https://making-history-test-pressing.vercel.app/#t=' + token);
    const popupPromise = context.waitForEvent('page');
    await page.locator('#pressing-play').click();
    const popup = await popupPromise;
    popup.on('pageerror', e => errors.push(e.message));
    await popup.waitForLoadState('domcontentloaded');
    await popup.waitForFunction(() => window.__rp?.listener?.number === 7, null, { timeout: 60000 });
    assert.equal(new URL(popup.url()).origin, 'https://making-history-test-pressing.vercel.app');
    assert.equal(new URL(popup.url()).hash, '#t=' + token);
    assert.equal(await popup.locator('html').getAttribute('data-state'), 'play');
    assert.equal(await popup.locator('#who').textContent(), 'No. 7');
    assert.match(await popup.title(), /Test Pressing · No\. 7/);
    await popup.waitForSelector('html.ready', { timeout: 60000 });
    fs.mkdirSync(path.join(output, 'screenshots'), { recursive: true });
    await popup.screenshot({ path: path.join(output, 'screenshots/gift-live-handoff.png') });
    assert(!await popup.evaluate(t => JSON.stringify({ ...localStorage, ...sessionStorage }).includes(t), token));
    assert.deepEqual(errors, []);
    assert.deepEqual(calls, ['vinyl_interest_count', 'register_vinyl_interest_v2', 'test_pressing_lookup']);
    const report = { status: 'PASS', destination: 'https://making-history-test-pressing.vercel.app/', title: await popup.title(), listener: await popup.evaluate(() => window.__rp.listener), mockedRPCs: calls, realSignups: 0, realEmails: 0, errors };
    fs.writeFileSync(path.join(output, 'gift-live-handoff.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
