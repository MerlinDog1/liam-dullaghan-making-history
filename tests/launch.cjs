// Launch QA. All Supabase requests intercepted; no real list writes.
// Requires a root HTTP server with Range support for the unmocked media checks.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const root = path.resolve(__dirname, '..');
const base = process.env.PLAYER_BASE || 'http://127.0.0.1:4397';
const output = process.env.QA_OUTPUT || path.join(root, 'test-output/launch');
const shots = path.join(output, 'screenshots');
fs.mkdirSync(shots, { recursive: true });
const library = JSON.parse(fs.readFileSync(path.join(root, 'music/library.json')));
const results = [];
const pass = (name, detail) => { results.push({ name, detail, pass: true }); console.log('PASS', name); };
const baseline = process.env.PHONE_BASELINE_REF || '4dc3251';
const baselineFile = name => execFileSync('git', ['show', baseline + ':' + name], { cwd: root });
const errors = [];
let browser;
async function safeContext(options = {}) {
  const context = await browser.newContext({ reducedMotion: 'reduce', ...options });
  await context.route('https://*.supabase.co/**', route => {
    assert(route.request().url().endsWith('/vinyl_interest_count'), 'No signup or unknown RPC in homepage QA');
    return route.fulfill({ contentType: 'application/json', body: '6' });
  });
  return context;
}
function watch(page) {
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
}
async function ready(page) {
  await page.waitForSelector('.menu-row');
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(i => i.decode()));
  });
}
(async () => {
  // Real HTTP 206 response bytes, not browser-routed media.
  for (const track of library.tracks) {
    const file = path.join(root, 'music', track.src);
    const stat = fs.statSync(file);
    const start = Math.floor(stat.size / 2), end = start + 1023;
    const url = new URL(track.src, new URL('/music/library.json', base));
    const response = await fetch(url, { headers: { Range: 'bytes=' + start + '-' + end } });
    assert.equal(response.status, 206, track.id);
    assert.equal(response.headers.get('content-range'), 'bytes ' + start + '-' + end + '/' + stat.size);
    assert.match(response.headers.get('content-type'), /audio\/mpeg/);
    const expected = Buffer.alloc(1024), fd = fs.openSync(file, 'r');
    fs.readSync(fd, expected, 0, expected.length, start); fs.closeSync(fd);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected, track.id);
  }
  pass('All 87 MP3 mid-file byte ranges return 206 and exact bytes');

  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  // Compare before/after in the same browser with fresh storage and reduced motion.
  const captures = [];
  for (const old of [true, false]) {
    const context = await safeContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const page = await context.newPage(); watch(page);
    if (old) {
      await page.route('**/ipod/', route => route.fulfill({ contentType: 'text/html', body: baselineFile('ipod/index.html') }));
      await page.route('**/ipod/player.css', route => route.fulfill({ contentType: 'text/css', body: baselineFile('ipod/player.css') }));
    }
    const deskRequests = [];
    page.on('request', r => { if (r.url().includes('/desk/')) deskRequests.push(r.url()); });
    await page.goto(base + '/ipod/'); await ready(page);
    captures.push(await page.screenshot({ path: path.join(shots, old ? 'ipod-phone-before.png' : 'ipod-phone-390x844.png') }));
    assert.deepEqual(deskRequests, []);
    if (!old) {
      for (const label of ['Music', 'Songs']) {
        await page.locator('.screen-page:not([aria-hidden="true"]) .row-label').filter({ hasText: new RegExp('^' + label + '$') }).click();
      }
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('audio').currentTime > .5);
      await page.keyboard.press('Enter'); // native wheel scrub mode
      for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowDown');
      await page.waitForFunction(() => document.querySelector('audio').currentTime > 18);
      assert.equal(await page.locator('audio').evaluate(a => a.paused), false);
      pass('Unmocked HTTP media plays and wheel-seeks on phone', await page.locator('audio').evaluate(a => ({ time: a.currentTime, seekable: a.seekable.end(0), source: a.currentSrc })));
    }
    await context.close();
  }
  assert(captures[0].equals(captures[1]), '390×844 phone is pixel-identical to the release branch');
  pass('390×844 phone screenshot is pixel-identical to ' + baseline);

  for (const [width, height] of [[320, 740], [390, 844], [1024, 768], [1440, 900]]) {
    for (const theme of ['dark', 'light']) {
      const context = await safeContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
      const page = await context.newPage(); watch(page);
      await page.goto(base + '/');
      if (theme === 'light') await page.locator('[data-theme-choice="light"]').click();
      const section = page.locator('#player');
      await section.scrollIntoViewIfNeeded();
      await page.evaluate(() => { const y = document.querySelector('#player').getBoundingClientRect().top + scrollY - 80; scrollTo({ top: y, behavior: 'instant' }); });
      await page.locator('#player img').evaluate(i => i.decode());
      // owner 11 Dec 2026: vinyl sits above the iPod (hero, vinyl, iPod)
      assert.equal(await section.evaluate(s => s.previousElementSibling.id), 'vinyl');
      assert.equal(await section.evaluate(s => s.previousElementSibling.previousElementSibling.className), 'hero');
      // owner 11 Dec 2026: the 'Play it like it's 2011' kicker is removed
      assert.doesNotMatch(await section.innerText(), /Play it like it’s 2011/i);
      assert.match(await section.innerText(), /87 early versions, demos and covers from the archive\./);
      const button = page.getByRole('link', { name: 'Open the iPod', exact: true });
      assert.equal(await button.getAttribute('href'), '/ipod/');
      assert.equal(await page.locator('.desktop-nav a[href="/ipod/"]').count(), 1);
      assert.equal(await page.locator('.mobile-panel a[href="/ipod/"]').count(), 1);
      assert(await page.locator('#player img').evaluate(i => i.naturalWidth > 0));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert(await section.evaluate(s => [...s.querySelectorAll('h2,p,a')].every(e => e.scrollWidth <= e.clientWidth + 1)), 'No clipped copy in player block');
      if ([390, 1440].includes(width)) await page.screenshot({ path: path.join(shots, 'homepage-' + width + '-' + theme + '.png') });
      await button.click();
      await ready(page);
      assert.equal(new URL(page.url()).pathname, '/ipod/');
      pass('Homepage ' + width + ' ' + theme + ': top block, copy, nav, real iPod link, no overflow');
      await context.close();
    }
  }
  assert.deepEqual(errors, []);
  pass('No console or page errors');
})().catch(error => {
  console.error(error); results.push({ pass: false, error: String(error.stack) }); process.exitCode = 1;
}).finally(async () => {
  await browser?.close();
  fs.writeFileSync(path.join(output, 'launch-results.json'), JSON.stringify({ base, results, errors }, null, 2));
});
