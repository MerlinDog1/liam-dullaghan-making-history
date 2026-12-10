// Browser + CLI release checks. No external registrations; all Supabase RPCs intercepted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const root = path.resolve(__dirname, '..');
const base = process.env.PLAYER_BASE || 'http://127.0.0.1:4397';
const output = process.env.QA_OUTPUT || path.join(root, 'test-output/release');
const config = JSON.parse(fs.readFileSync(path.join(root, 'assets/links.json')));
const fixtures = {
  spotify: 'https://open.spotify.com/album/TEST',
  apple: 'https://music.apple.com/gb/album/test/123',
  youtube: 'https://music.youtube.com/playlist?list=TEST',
  amazon: 'https://music.amazon.co.uk/albums/TEST',
  tidal: 'https://tidal.com/browse/album/123',
  deezer: 'https://www.deezer.com/album/123',
  bandcamp: 'https://test-artist.bandcamp.com/album/test',
  facebook: 'https://www.facebook.com/test',
  instagram: 'https://www.instagram.com/test/',
};
const results = [], errors = [];
const pass = name => { results.push({ name, pass: true }); console.log('PASS', name); };
let browser, temporary;
fs.mkdirSync(output, { recursive: true });

(async () => {
  // Exercise the real CLI against a disposable directory, never fake URLs in the release tree.
  temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-release-links-'));
  for (const dir of ['tools', 'assets']) fs.mkdirSync(path.join(temporary, dir));
  for (const file of ['tools/set-links.mjs', 'assets/release-links.mjs', 'assets/links.json']) {
    fs.copyFileSync(path.join(root, file), path.join(temporary, file));
  }
  const file = path.join(temporary, 'assets/links.json');
  const cli = args => spawnSync(process.execPath, [path.join(temporary, 'tools/set-links.mjs'), ...args], { encoding: 'utf8' });
  assert.equal(cli(Object.entries(fixtures).flatMap(([k, v]) => ['--' + k, v])).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), fixtures);
  pass('CLI fills all nine services in a single call');
  const before = fs.readFileSync(file, 'utf8');
  for (const args of [
    ['--spotify', 'http://open.spotify.com/album/test'],
    ['--spotify', 'https://open.spotify.com.evil.example/test'],
    ['--spotify', 'https://open.spotify.com@evil.example/'],
    ['--spotify', 'https://name:password@open.spotify.com/album/test'],
    ['--bandcamp', 'https://notbandcamp.com/album/test'],
    ['--apple', 'javascript:alert(1)'],
    ['--instagram', 'https://www.instagram.com:8443/test'],
    ['--unknown', 'https://example.com'],
    ['--spotify'],
    ['--spotify', fixtures.spotify, '--spotify', fixtures.spotify],
    ['--apple', fixtures.apple, '--spotify', 'https://example.com/'],
  ]) {
    assert.notEqual(cli(args).status, 0);
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'Rejected command must not partially write');
  }
  assert.equal(cli(['--spotify', '', '--dry-run']).status, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  pass('CLI rejects wrong schemes/domains/credentials/ports/options atomically; dry-run leaves bytes unchanged');
  assert.equal(cli(['--spotify', '']).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), { ...fixtures, spotify: '' });
  pass('CLI clearing hides one service and preserves all other values');

  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    for (const [name, links] of [['empty', {}], ['filled', fixtures], ['partial', { spotify: fixtures.spotify, bandcamp: fixtures.bandcamp }],
      ['invalid', { spotify: 'https://open.spotify.com.evil.example/', bandcamp: 'javascript:alert(1)' }], ['unavailable', null]]) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
      await context.route('https://*.supabase.co/**', route => {
        assert(route.request().url().endsWith('/vinyl_interest_count'));
        return route.fulfill({ contentType: 'application/json', body: '6' });
      });
      await context.route('**/assets/links.json', route => links === null
        ? route.abort()
        : route.fulfill({ contentType: 'application/json', body: JSON.stringify(links) }));
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(base + '/');
      await page.waitForFunction(() => document.documentElement.dataset.releaseLinksReady === 'true');
      const valid = ['filled', 'partial'].includes(name) ? links : {};
      for (const [key, url] of Object.entries(fixtures)) {
        const anchors = page.locator('[data-release-link="' + key + '"]');
        assert.equal(await anchors.count(), ['facebook', 'instagram'].includes(key) ? 2 : 1);
        for (const anchor of await anchors.all()) {
          assert.equal(await anchor.getAttribute('href'), valid[key] || null);
          assert.equal(await anchor.evaluate(el => el.hidden), !valid[key]);
          if (!valid[key]) assert.equal(await anchor.isVisible(), false);
        }
      }
      assert.equal(await page.locator('a[href="#"]:visible').count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      for (const theme of ['dark', 'light']) {
        await page.locator('[data-theme-choice="' + theme + '"]').click();
        if (['empty', 'filled'].includes(name)) await page.screenshot({ path: path.join(output, name + '-' + width + '-' + theme + '.png') });
      }
      if (width < 600) {
        await page.locator('.menu-toggle').click();
        for (const key of ['facebook', 'instagram']) {
          assert.equal(await page.locator('.panel-socials [data-release-link="' + key + '"]').isVisible(), !!valid[key]);
        }
        assert.equal(await page.locator('a[href="#"]:visible').count(), 0);
        await page.locator('.panel-close').click();
      }
      if (name === 'empty') {
        assert.equal(await page.locator('a[href="mailto:hello@liamdullaghan.com"]').count(), 2);
        await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: async value => { window.copiedPage = value; }
        } }));
        await page.getByRole('button', { name: 'Copy page link', exact: true }).click();
        assert.equal(await page.evaluate(() => window.copiedPage), base + '/');
        assert.equal(await page.locator('meta[property="og:image"]').getAttribute('content'), 'https://liamdullaghan.com/assets/making-history-share.jpg');
        assert.equal(await page.locator('meta[name="twitter:image"]').getAttribute('content'), 'https://liamdullaghan.com/assets/making-history-share.jpg');
        assert.equal(await page.locator('meta[name="twitter:card"]').getAttribute('content'), 'summary_large_image');
        assert.equal(await page.locator('meta[property="og:url"]').getAttribute('content'), 'https://liamdullaghan.com/');
        assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://liamdullaghan.com/');
        assert(!/autumn/.test(await page.locator('#vinyl .section-copy').innerText()));
        for (const [asset, dimensions] of [['making-history-share.jpg', [1200, 630]], ['favicon.png', [32, 32]], ['apple-touch-icon.png', [180, 180]]]) {
          assert.deepEqual(await page.evaluate(async asset => {
            const im = new Image(); im.src = './assets/' + asset; await im.decode(); return [im.naturalWidth, im.naturalHeight];
          }, asset), dimensions);
        }
      }
      pass(width + 'px ' + name + ': valid buttons only, no dead links/overflow; both themes and mobile menu');
      await context.close();
    }
  }
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(base + '/');
  assert.equal(await page.locator('[data-release-link]:visible').count(), 0);
  assert.equal(await page.locator('a[href="#"]:visible').count(), 0);
  await context.close();
  pass('Unfilled buttons also remain hidden without JavaScript');
  assert.deepEqual(errors, []);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'assets/links.json'))), config);
  pass('No page errors, no source config changes, no signup calls');
})().catch(error => {
  results.push({ pass: false, error: String(error.stack) }); console.error(error); process.exitCode = 1;
}).finally(async () => {
  await browser?.close();
  if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
  fs.writeFileSync(path.join(output, 'release-results.json'), JSON.stringify({ base, results, errors }, null, 2));
});
