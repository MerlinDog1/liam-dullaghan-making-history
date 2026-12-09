const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { firstTrack, lyricsFor, mediaRanges } = require('./library-fixture.cjs');
const { webkit } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const base = process.env.PLAYER_BASE || 'http://127.0.0.1:4291';
const out = process.env.PLAYER_SCREENSHOTS || 'test-output/device';
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await webkit.launch({ headless: true });
  const results = [], errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    page.setDefaultTimeout(15000); page.setDefaultNavigationTimeout(20000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await mediaRanges(page);
    await page.goto(`${base}/ipod/`); await page.waitForSelector('.menu-row');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    assert(await page.locator('audio').evaluate(a => a.canPlayType('audio/mpeg')), 'This Linux WebKit needs GStreamer MP3 codecs; see README.');
    for (const label of ['Music', 'Songs']) {
      await page.locator('.screen-page:not([aria-hidden="true"]) .row-label', { hasText: new RegExp(`^${label}$`) }).click();
      await page.waitForTimeout(300);
    }
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.track-title').innerText(), firstTrack.title);
    if (firstTrack.versionOf) assert.equal(await page.locator('.track-credit').innerText(), `Early version of ${firstTrack.versionOf}`);
    // Allow native decoder startup, then compare independent clock samples.
    await page.waitForTimeout(4000);
    const initial = await page.locator('audio').evaluate(a => ({ time: a.currentTime, paused: a.paused, ready: a.readyState, error: a.error ? { code: a.error.code, message: a.error.message } : null }));
    console.log('WebKit media state:', initial);
    assert(initial.time > .4 && !initial.paused, JSON.stringify(initial));
    const before = initial.time;
    await page.waitForTimeout(1000);
    const after = await page.locator('audio').evaluate(a => a.currentTime);
    assert(after > before + .4);
    results.push({ name: 'WebKit native MP3 playback advances with correct HTTP byte ranges', pass: true, before, after });
    await page.screenshot({ path: path.join(out, 'phone-393x852-webkit-now-playing.png') });
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#volume-title').innerText(), 'Use the volume buttons');
    assert(!await page.locator('.volume-meter').isVisible());
    results.push({ name: 'iOS system-volume limitation is represented honestly', pass: true });
    await page.keyboard.press(' '); assert(await page.locator('audio').evaluate(a => a.paused));
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    const lyrics = lyricsFor(firstTrack);
    if (lyrics) await page.waitForFunction(text => document.querySelector('.lyrics-text')?.textContent === text, lyrics, { polling: 100 });
    if (firstTrack.lyricsNote) assert.equal(await page.locator('.lyrics-note').textContent(), firstTrack.lyricsNote);
    results.push({ name: 'WebKit pause, centre-button modes and lyrics work', pass: true });
    assert.deepEqual(errors, []); results.push({ name: 'No WebKit console errors or uncaught exceptions', pass: true });
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'webkit-results.json'), JSON.stringify({ date: new Date().toISOString(), results, errors }, null, 2));
    for (const result of results) console.log('PASS', result.name);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
