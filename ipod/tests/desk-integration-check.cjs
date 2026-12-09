/* Integrated page check: the real player on the desk scene, plus the phone
   page staying desk-free. Run against a root-level HTTP server:
     python3 -m http.server 4293 --bind 127.0.0.1
     PLAYER_BASE=http://127.0.0.1:4293 node ipod/tests/desk-integration-check.cjs */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { tracks, firstTrack, collectionContract } = require('./library-fixture.cjs');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const base = process.env.PLAYER_BASE || 'http://127.0.0.1:4293';
const out = process.env.PLAYER_SCREENSHOTS || 'test-output/integrated';
fs.mkdirSync(out, { recursive: true });
const results = [], errors = [];
const ok = (name, detail) => { results.push({ name, pass: true, detail }); console.log('PASS', name, detail === undefined ? '' : JSON.stringify(detail)); };
const active = '.screen-page:not([aria-hidden="true"])';

async function deskReady(page) {
  await page.waitForSelector('html.desk-active');
  await page.waitForSelector('.menu-row');
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.desk-scene img')].map(img => img.decode().catch(() => {})));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.waitForTimeout(400);
}

function geometry() {
  const device = document.querySelector('#ipod');
  const box = device.getBoundingClientRect();
  const hint = document.querySelector('.gesture-hint');
  const hintBox = hint.getBoundingClientRect();
  const hintStyle = getComputedStyle(hint);
  const plug = document.querySelector('.desk-cable [data-plug]');
  const plugBox = plug ? plug.getBoundingClientRect() : null;
  // Where the jack is on the rotated device: rotate the top-edge point about the centre.
  const m = new DOMMatrix(getComputedStyle(device).transform);
  const jackX = parseFloat(getComputedStyle(device).getPropertyValue('--desk-jack-x')) || .16;
  const lx = (jackX - .5) * device.offsetWidth, ly = (.003 - .5) * device.offsetHeight;
  const jack = { x: box.left + box.width / 2 + m.a * lx + m.c * ly, y: box.top + box.height / 2 + m.b * lx + m.d * ly };
  const label = document.querySelector('.screen-page:not([aria-hidden="true"]) .row-label');
  const labelSize = label ? label.getBoundingClientRect().height : 0;
  return {
    w: innerWidth, h: innerHeight,
    sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight,
    device: box.toJSON(), deviceWidth: device.offsetWidth,
    transform: getComputedStyle(device).transform,
    hint: { visible: hintStyle.display !== 'none' && hintStyle.visibility !== 'hidden' && Number(hintStyle.opacity) > 0, box: hintBox.toJSON() },
    plug: plugBox && plugBox.toJSON(), jack,
    rowHeight: labelSize,
    deskChildren: document.querySelector('.desk-scene').childElementCount,
  };
}

(async () => {
  let browser;
  try {
    ok('Reviewed collection order and early-version front block', collectionContract());
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });

    for (const [w, h] of [[1024, 768], [1280, 800], [1440, 900], [1920, 1080], [2560, 1440]]) {
      const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const bytes = { total: 0, desk: 0 };
      page.on('pageerror', error => errors.push(`${w}x${h} ${error.message}`));
      page.on('console', message => { if (message.type() === 'error') errors.push(`${w}x${h} ${message.text()}`); });
      page.on('response', async response => {
        if (response.url().includes('/music/audio/')) return;
        const length = Number(response.headers()['content-length'] || 0);
        bytes.total += length; if (response.url().includes('/desk/')) bytes.desk += length;
      });
      await page.goto(`${base}/ipod/`);
      await deskReady(page);
      const g = await page.evaluate(geometry);
      assert.equal(g.sw, g.w, 'no horizontal scroll'); assert.equal(g.sh, g.h, 'no vertical scroll');
      assert(g.device.left >= 0 && g.device.top >= 0 && g.device.right <= g.w && g.device.bottom <= g.h, `device inside viewport ${JSON.stringify(g.device)}`);
      assert(g.deskChildren > 0, 'desk scene mounted');
      assert(g.plug, 'earbud plug drawn');
      // The plug's connector end must sit on the rotated device's jack point (within a few px).
      assert(g.jack.x >= g.plug.left - 4 && g.jack.x <= g.plug.right + 4 && g.jack.y >= g.plug.top - 4 && g.jack.y <= g.plug.bottom + 4, `plug meets the jack ${JSON.stringify({ plug: g.plug, jack: g.jack })}`);
      if (g.hint.visible) {
        assert(g.hint.box.bottom <= g.h && g.hint.box.top >= 0, 'hint on screen');
        const overlapsDevice = !(g.hint.box.right < g.device.left || g.hint.box.left > g.device.right || g.hint.box.bottom < g.device.top || g.hint.box.top > g.device.bottom);
        assert(!overlapsDevice, `hint does not overlap the device ${JSON.stringify(g.hint.box)}`);
      }
      assert(g.rowHeight >= 13, `menu text readable, row label ${g.rowHeight}px`);
      await page.screenshot({ path: path.join(out, `desk-${w}x${h}.png`) });
      ok(`${w}×${h}: desk mounted, device on screen, no scroll, plug on the jack`, { device: g.device, deviceWidth: g.deviceWidth, rowLabelPx: g.rowHeight, hint: g.hint.visible ? g.hint.box : 'hidden', kB: Math.round(bytes.total / 1024), deskKB: Math.round(bytes.desk / 1024) });
      if (w === 1920) { assert(bytes.total < 1.6 * 1024 * 1024, `1920 page weight ${bytes.total}`); ok('1920 total transfer under 1.6 MB (audio excluded)', Math.round(bytes.total / 1024) + ' kB'); }

      if (w === 1440) {
        await page.evaluate(() => { window.playerEvents = []; addEventListener('ipod:state', event => window.playerEvents.push(event.detail)); });
        const selected = () => page.evaluate(sel => [...document.querySelectorAll(`${sel} .menu-row`)].findIndex(row => row.getAttribute('aria-selected') === 'true'), active);
        const wheel = await page.locator('#wheel').boundingBox();
        const cx = wheel.x + wheel.width / 2, cy = wheel.y + wheel.height / 2, r = wheel.width * .4;
        const start = await selected();
        await page.mouse.move(cx + r, cy); await page.mouse.wheel(0, 120); await page.waitForTimeout(350);
        const afterScroll = await selected();
        assert.notEqual(afterScroll, start, 'scroll wheel moves the selection');
        ok('Mouse scroll over the rotated wheel moves the selection', { start, afterScroll });
        const at = deg => ({ x: cx + Math.cos(deg * Math.PI / 180) * r, y: cy + Math.sin(deg * Math.PI / 180) * r });
        let p = at(-90); await page.mouse.move(p.x, p.y); await page.mouse.down();
        for (let deg = -85; deg <= -90 + 75; deg += 5) { p = at(deg); await page.mouse.move(p.x, p.y); }
        await page.mouse.up(); await page.waitForTimeout(350);
        const afterDrag = await selected();
        assert.notEqual(afterDrag, afterScroll, 'mouse drag around the wheel moves the selection');
        ok('Mouse drag around the rotated wheel moves the selection', { afterScroll, afterDrag });
        // Home position, then Music > Songs > the opening collection track by clicking the real buttons.
        for (let i = 0; i < 4; i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
        for (let i = 0; i < 8; i++) { await page.keyboard.press('ArrowUp'); await page.waitForTimeout(60); }
        const centre = await page.locator('.centre-button').boundingBox();
        const pressCentre = async () => { await page.mouse.click(centre.x + centre.width / 2, centre.y + centre.height / 2); await page.waitForTimeout(450); };
        await pressCentre();
        const viewAfterMusic = await page.locator(active).getAttribute('data-view');
        const songsIndex = await page.evaluate(sel => [...document.querySelectorAll(`${sel} .row-label`)].findIndex(label => label.textContent.trim() === 'Songs'), active);
        assert(songsIndex >= 0, 'Music menu lists Songs');
        for (let i = 0; i < songsIndex; i++) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(80); }
        await pressCentre();
        assert.deepEqual(await page.locator(`${active} .row-label`).allTextContents(),tracks.map(track=>track.title));
        await pressCentre();
        assert.equal(await page.locator('.track-title').innerText(),firstTrack.title);
        if(firstTrack.versionOf) assert.equal(await page.locator('.track-credit').innerText(),`Early version of ${firstTrack.versionOf}`);
        await page.waitForFunction(() => document.querySelector('audio').currentTime > 0.6, null, { timeout: 15000 });
        const playing = await page.evaluate(() => ({ t: document.querySelector('audio').currentTime, paused: document.querySelector('audio').paused, title: document.querySelector('#screen-title').textContent, events: window.playerEvents.slice(-3) }));
        assert.equal(playing.paused, false);
        assert(playing.events.some(event => event.playing === true && event.track?.id === firstTrack.id), 'ipod:state reported the actual opening track playing');
        await page.waitForTimeout(800);
        assert(await page.locator('audio').evaluate(audio=>audio.currentTime) > playing.t + .4, 'native playback time advances');
        await page.screenshot({ path: path.join(out, 'desk-1440x900-now-playing.png') });
        ok('Desk centre button plays the opening collection track in JSON order', { track:firstTrack.title, viewAfterMusic, ...playing });
        if(firstTrack.lyricsNote) {
          await pressCentre(); await pressCentre();
          assert.equal(await page.locator('.lyrics-note').textContent(),firstTrack.lyricsNote);
          assert(await page.locator('.lyrics-note').evaluate(el=>el.nextElementSibling?.classList.contains('lyrics-text')));
          ok('Early-version lyrics note is separate from the lyric text on the desk');
          await pressCentre();
        }
        const menu = await page.locator('.menu-button').boundingBox();
        await page.mouse.click(menu.x + menu.width / 2, menu.y + menu.height / 2); await page.waitForTimeout(400);
        assert.equal(await page.locator(active).getAttribute('data-view'),'songs');
        ok('MENU button clickable on the desk', await page.locator(active).getAttribute('data-view'));
        await page.mouse.move(cx + r,cy);
        for(let turn=0;turn<Math.ceil(tracks.length/8)+1 && await selected()<tracks.length-1;turn++) {
          await page.mouse.wheel(0,224); await page.waitForTimeout(70);
        }
        assert.equal(await selected(),tracks.length-1);
        assert.equal(await page.locator(`${active} .selected .row-label`).innerText(),tracks.at(-1).title);
        await pressCentre();
        assert.equal(await page.locator('.track-count > span').first().innerText(),`${tracks.length} of ${tracks.length}`);
        await page.waitForFunction(()=>document.querySelector('audio').currentTime>.3);
        ok('Desktop wheel reaches and plays the final collection song',tracks.at(-1).title);
        const coverIndex=tracks.findIndex(t=>t.cover);
        if(coverIndex>=0) {
          await page.keyboard.press('Escape'); await page.waitForTimeout(300);
          for(let i=await selected();i>coverIndex;i--) await page.keyboard.press('ArrowUp');
          await page.waitForTimeout(300); assert.equal(await selected(),coverIndex); await pressCentre();
          assert.equal(await page.locator('.track-credit').innerText(),`${tracks[coverIndex].coverOf} cover`);
          await pressCentre(); await pressCentre();
          assert.equal(await page.locator('.lyrics-text').innerText(),`${tracks[coverIndex].coverOf} cover. Lyrics are not included for covers.`);
          assert(await page.locator('.lyrics-note').isHidden());
          await pressCentre();
          ok('Desk cover credit renders and cover lyrics are excluded',tracks[coverIndex].title);
        }

        // Narrow the window: the scene unmounts; widen again: it comes back once.
        await page.setViewportSize({ width: 800, height: 900 }); await page.waitForTimeout(400);
        const narrow = await page.evaluate(() => ({ active: document.documentElement.classList.contains('desk-active'), children: document.querySelector('.desk-scene').childElementCount, device: document.querySelector('#ipod').getBoundingClientRect().toJSON(), sw: document.documentElement.scrollWidth, w: innerWidth }));
        assert.equal(narrow.active, false); assert.equal(narrow.children, 0); assert.equal(narrow.sw, narrow.w);
        await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(600);
        const wide = await page.evaluate(() => ({ active: document.documentElement.classList.contains('desk-active'), worlds: document.querySelectorAll('.desk-world').length }));
        assert.equal(wide.active, true); assert.equal(wide.worlds, 1);
        assert.equal(await page.evaluate(() => document.querySelector('audio').paused), false, 'music keeps playing through the resize');
        ok('Resize round-trip: desk removed when narrow, rebuilt once when wide, music uninterrupted', { narrow: narrow.device, wide });
      }
      await context.close();
    }

    // Phone: no desk DOM and no desk downloads at all.
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const page = await phone.newPage();
    const urls = [];
    page.on('request', request => urls.push(request.url()));
    page.on('pageerror', error => errors.push(`phone ${error.message}`));
    page.on('console', message => { if (message.type() === 'error') errors.push(`phone ${message.text()}`); });
    await page.goto(`${base}/ipod/`); await page.waitForSelector('.menu-row'); await page.waitForTimeout(800);
    const phoneState = await page.evaluate(() => ({ active: document.documentElement.classList.contains('desk-active'), children: document.querySelector('.desk-scene').childElementCount, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, w: innerWidth, h: innerHeight }));
    const deskRequests = urls.filter(url => url.includes('/desk/'));
    assert.deepEqual(deskRequests, []); assert.equal(phoneState.active, false); assert.equal(phoneState.children, 0);
    assert.equal(phoneState.sw, phoneState.w); assert.equal(phoneState.sh, phoneState.h);
    await page.screenshot({ path: path.join(out, 'phone-390x844-player.png') });
    ok('Phone 390×844: no desk DOM, zero desk requests, no scrolling', { requests: urls.length, ...phoneState });
    await phone.close();

    assert.deepEqual(errors, []);
    ok('No page or console errors');
  } catch (error) {
    results.push({ name: 'failure', pass: false, detail: String(error && error.stack || error) });
    console.error(error); process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    fs.writeFileSync(path.join(out, 'desk-integration-results.json'), JSON.stringify({ base, errors, results }, null, 2));
  }
})();
