/* Run against a root-level HTTP server; no npm install/build needed for the player. */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { library: actualLibrary, tracks, firstTrack, assetUrl, lyricsFor, mediaRanges, collectionContract } = require('./library-fixture.cjs');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const base = process.env.PLAYER_BASE || 'http://127.0.0.1:4291';
const out = process.env.PLAYER_SCREENSHOTS || 'test-output/device';
fs.mkdirSync(out, { recursive: true });
const results = [], errors = [];
const ok = (name, detail) => { results.push({ name, pass: true, detail }); console.log('PASS', name, detail || ''); };
const active = '.screen-page:not([aria-hidden="true"])';
async function choose(page, label) {
  const row = page.locator(`${active} .menu-row`).filter({ has: page.locator('.row-label', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
  await row.click(); await page.waitForTimeout(250);
}
async function key(page, key, count = 1) { for (let i = 0; i < count; i++) await page.keyboard.press(key); await page.waitForTimeout(260); }
async function main(page) { for (let i = 0; i < 6 && await page.locator(`${active}`).getAttribute('data-view') !== 'root'; i++) await key(page, 'Escape'); }
async function snap(page, filename) { await page.screenshot({ path: path.join(out, filename) }); }
async function touchTurn(page, degrees) {
  const cdp = await page.context().newCDPSession(page);
  const b = await page.locator('#wheel').boundingBox(), cx = b.x + b.width / 2, cy = b.y + b.height / 2, r = b.width * .4;
  const point = angle => ({ x: cx + Math.cos(angle * Math.PI / 180) * r, y: cy + Math.sin(angle * Math.PI / 180) * r, radiusX: 3, radiusY: 3, force: 1, id: 1 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(-90)] });
  for (let angle = -90 + 5; angle <= -90 + degrees; angle += 5) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(angle)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(80); await cdp.detach();
}
async function songOrder(page, expected = tracks) {
  assert.deepEqual(await page.locator(`${active} .row-label`).allTextContents(), expected.map(track => track.title));
}
async function lyricsView(page, track) {
  const expected = lyricsFor(track);
  if (expected) await page.waitForFunction(text => document.querySelector('.lyrics-text')?.textContent === text, expected);
  else if (!track.cover) assert.equal(await page.locator('.lyrics-text').innerText(), 'No lyrics for this song yet.');
  const note = page.locator('.lyrics-note');
  if (track.lyricsNote) {
    assert.equal(await note.textContent(), track.lyricsNote);
    assert(await note.isVisible());
    assert(await note.evaluate(el => el.nextElementSibling?.classList.contains('lyrics-text')), 'note is separate from and before the lyrics');
  } else assert(await note.isHidden());
}
async function coverView(page, track) {
  assert.equal(await page.locator('.track-credit').innerText(), `${track.coverOf} cover`);
  const album = actualLibrary.albums.find(album => album.id === track.album);
  assert.equal(await page.locator('.now-art').getAttribute('src'), assetUrl(album.artSmall || album.art, 'art'), 'covers keep the collection artwork');
  const requests = [];
  const watch = request => { if (request.resourceType() === 'fetch') requests.push(request.url()); };
  page.on('request', watch);
  await key(page, 'Enter', 2);
  assert.equal(await page.locator('.lyrics-text').innerText(), `${track.coverOf} cover. Lyrics are not included for covers.`);
  await lyricsView(page, track);
  assert.deepEqual(requests, [], 'opening a cover never fetches lyrics');
  page.off('request', watch);
}
async function newPage(browser, size, ios = false) {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: size[2] || 1, isMobile: true, hasTouch: true,
    ...(ios ? { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' } : {}) });
  page.setDefaultTimeout(15000); page.setDefaultNavigationTimeout(20000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => { window.playerEvents = []; window.addEventListener('ipod:state', event => window.playerEvents.push(event.detail)); });
  return page;
}
(async () => {
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
    for (const size of [[393,852,3],[375,667,2],[360,800,2]]) {
      const p = await newPage(browser,size); if(size[0] === 393) await mediaRanges(p); await p.goto(`${base}/ipod/`); await p.waitForSelector('.menu-row'); assert.equal(await p.title(),'Demos & Outtakes — pocket player'); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(300);
      const layout = await p.evaluate(() => ({ w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, device: document.querySelector('#ipod').getBoundingClientRect().toJSON() }));
      assert.equal(layout.sw,layout.w); assert.equal(layout.sh,layout.h);
      assert(Math.abs(layout.device.height / layout.device.width - 103.5/61.8) < .001); assert(layout.device.y > 0 && layout.device.bottom < layout.h);
      await snap(p,`phone-${size[0]}x${size[1]}-menu.png`); ok(`${size[0]}×${size[1]} fits without scrolling; physical proportions`,layout.device);
      if (size[0] !== 393) { if(size[0] === 375) { await choose(p,'Music');await choose(p,'Songs');await key(p,'Enter');await p.waitForFunction(()=>document.querySelector('audio').currentTime>.5);ok('Unmodified python HTTP server: real MP3 playback advances'); } await p.close(); continue; }
      await touchTurn(p,60);
      assert.notEqual(await p.locator(`${active} .selected`).getAttribute('data-index'),'0'); ok('Real touch-drag rotation moves selection');
      await key(p,'ArrowUp',10); await key(p,'Enter'); await key(p,'ArrowDown',3); await key(p,'Enter');
      await songOrder(p);
      await snap(p,'phone-393x852-songs.png');
      ok('Songs follows the actual JSON collection order', tracks.length);
      ok('Early versions lead in album order; remaining songs and Oslo parts retain page order', collectionContract());
      if (tracks.length > 1) {
        for (let turn = 0; turn < Math.ceil(tracks.length / 48) + 1 && Number(await p.locator(`${active} .selected`).getAttribute('data-index')) < tracks.length - 1; turn++) await touchTurn(p,720);
        assert.equal(Number(await p.locator(`${active} .selected`).getAttribute('data-index')), tracks.length - 1);
        assert.equal(await p.locator(`${active} .selected .row-label`).innerText(), tracks.at(-1).title);
        await key(p,'Enter');
        assert.equal(await p.locator('.track-count > span').first().innerText(), `${tracks.length} of ${tracks.length}`);
        assert.equal(await p.locator('audio').getAttribute('src'), assetUrl(tracks.at(-1).src, 'audio'));
        await key(p,' '); await main(p); await choose(p,'Music'); await choose(p,'Songs');
        ok('Touch wheel reaches and selects the final collection song', tracks.at(-1).title);
      }
      assert.equal(await p.locator(`${active} .selected .row-label`).innerText(),firstTrack.title); await key(p,'Enter');
      await p.waitForFunction(() => document.querySelector('audio').currentTime > .4 && !document.querySelector('audio').paused, null, { timeout: 15000 });
      const started = await p.locator('audio').evaluate(a => a.currentTime); await p.waitForTimeout(850); assert(await p.locator('audio').evaluate(a => a.currentTime) > started + .4);
      assert.equal(await p.evaluate(() => navigator.mediaSession.metadata.title),firstTrack.title);
      assert.equal(await p.evaluate(() => navigator.mediaSession.metadata.album),'Demos & Outtakes');
      assert.equal(await p.locator('audio').getAttribute('src'), assetUrl(firstTrack.src, 'audio'));
      if (firstTrack.versionOf) {
        assert.equal(await p.locator('.track-credit').innerText(), `Early version of ${firstTrack.versionOf}`);
        assert(firstTrack.lyricsNote, 'the opening early version explains its lyrics');
      }
      const firstAlbum = actualLibrary.albums.find(album => album.id === firstTrack.album);
      assert.equal(await p.locator('.now-art').getAttribute('src'), assetUrl(firstAlbum.artSmall || firstAlbum.art, 'art'));
      ok('Opening track plays and currentTime advances; actual artwork, version credit and Media Session metadata', firstTrack.title);
      await snap(p,'phone-393x852-now-playing.png');
      await key(p,' '); assert(await p.locator('audio').evaluate(a => a.paused)); ok('Space pauses');
      await key(p,'Enter'); const before = await p.locator('audio').evaluate(a => a.currentTime); await key(p,'ArrowRight',3); assert(await p.locator('audio').evaluate(a => a.currentTime) > before + 5); ok('Centre selects scrubber; wheel seeks');
      await key(p,'Enter'); await lyricsView(p, firstTrack);
      await snap(p,'phone-393x852-lyrics.png');
      const scrollable = await p.locator('.lyrics-view').evaluate(e => e.scrollHeight > e.clientHeight);
      await key(p,'ArrowDown',10); if (scrollable) assert(await p.locator('.lyrics-view').evaluate(e => e.scrollTop) > 0);
      ok('Actual lyrics load; introductory note stays separate and wheel scrolls');
      await key(p,'Enter'); await main(p); await choose(p,'Settings'); await choose(p,'About');
      const about = await p.locator('.about-view dl').evaluate(dl => Object.fromEntries([...dl.children].map(row => [row.querySelector('dt').textContent, row.querySelector('dd').textContent])));
      assert.equal(about.Songs, String(tracks.length));
      assert.equal(about.Albums, String(actualLibrary.albums.filter(album => tracks.some(track => track.album === album.id)).length));
      assert.equal(await p.locator('.about-view h2').innerText(), 'Demos & Outtakes');
      ok('About shows the actual playable collection count', about);
      await key(p,'Escape'); await choose(p,'Clicker');
      assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('making-history-player-v1')).clicker),false); ok('Clicker setting persists');
      await choose(p,'Finish / Theme'); await choose(p,'Black · 5th generation'); await main(p); await choose(p,'Now Playing'); await snap(p,'phone-393x852-black.png');
      await main(p); await choose(p,'Settings'); await choose(p,'Finish / Theme'); await choose(p,'Silver · Classic'); await main(p); await choose(p,'Now Playing'); await snap(p,'phone-393x852-silver.png');
      await main(p); await choose(p,'Settings'); await choose(p,'Finish / Theme'); await choose(p,'White · 5th generation'); await choose(p,'OG monochrome'); await main(p); await p.evaluate(() => document.fonts.ready); await snap(p,'phone-393x852-og.png'); ok('White, Black, Silver and OG appearances');
      await choose(p,'Settings'); await choose(p,'Finish / Theme'); await choose(p,'Colour screen'); await main(p);
      await choose(p,'Photos'); await choose(p,'Studio photographs'); await p.waitForFunction(() => document.querySelector('.photo-view img')?.complete); await snap(p,'phone-393x852-photos.png');
      await key(p,'ArrowRight'); assert((await p.locator('.photo-view img').getAttribute('src')).includes('studio-2')); await key(p,'Enter'); assert((await p.locator('.photo-counter').innerText()).includes('▸')); ok('Photos advance and slideshow toggles');
      await main(p); await choose(p,'Videos'); await choose(p,'A Light on Shakespeare Road'); await key(p,' '); await p.waitForFunction(() => document.querySelector('video')?.currentTime > .2, { timeout:15000 }); assert(await p.locator('audio').evaluate(a=>a.paused)); await key(p,' '); await snap(p,'phone-393x852-video.png'); ok('Public Pat Fish video plays inside LCD; music is paused');
      await main(p); await choose(p,'Extras'); await choose(p,'Clock'); assert((await p.locator('.clock-time').innerText()).length > 3); await snap(p,'phone-393x852-clock.png'); ok('Clock uses local time');
      await main(p); await choose(p,'Now Playing');
      const next = await p.locator('[data-action="next"]').boundingBox(); const prior = await p.locator('audio').evaluate(a=>a.currentTime);
      await p.mouse.move(next.x + next.width/2,next.y+next.height/2);await p.mouse.down();await p.waitForTimeout(900);await p.mouse.up();
      assert(await p.locator('audio').evaluate(a=>a.currentTime)>prior+2);ok('Holding next scrubs');
      const play = await p.locator('[data-action="play"]').boundingBox();
      await p.mouse.move(play.x+play.width/2,play.y+play.height/2);await p.mouse.down();await p.waitForTimeout(2150);await p.mouse.up();
      assert(await p.locator('#ipod').evaluate(e=>e.classList.contains('is-asleep')));assert(await p.locator('audio').evaluate(a=>a.paused));ok('Holding play for 2 seconds sleeps screen');
      await p.locator('[data-action="select"]').click();assert(!await p.locator('#ipod').evaluate(e=>e.classList.contains('is-asleep')));ok('Touch wakes without activating');
      const stored = await p.evaluate(()=>JSON.parse(localStorage.getItem('making-history-player-v1')));assert.deepEqual(Object.keys(stored).sort(),['clicker','lastTrack','position','theme']);
      await p.reload();await p.waitForFunction(()=>document.querySelector('audio').currentTime>1);assert(await p.locator('audio').evaluate(a=>a.paused));ok('Restores last track/position without autoplay; saves only allowed fields');
      const stateEvents = await p.evaluate(()=>window.playerEvents);assert(stateEvents.some(e=>e.track?.id===firstTrack.id));ok('ipod:state emits documented track/position contract');
      await main(p); await choose(p,'Music'); await choose(p,'Playlists'); await choose(p,'All Songs'); await songOrder(p);
      await main(p); await choose(p,'Music'); await choose(p,'Albums'); await choose(p, firstAlbum.title); await songOrder(p, tracks.filter(track => track.album === firstAlbum.id));
      ok('All Songs and album lists retain collection order');
      const coverIndex = tracks.findIndex(track => track.cover && track.coverOf);
      if (coverIndex >= 0) {
        assert(tracks.filter(track => track.cover).every(track => !track.lyrics), 'collection covers have no lyrics file');
        await main(p); await choose(p,'Music'); await choose(p,'Songs'); await key(p,'ArrowDown',coverIndex); await key(p,'Enter');
        await coverView(p, tracks[coverIndex]); await snap(p,'phone-393x852-cover-lyrics.png');
        ok('Actual cover credits its original artist, retains collection artwork and has no lyrics', tracks[coverIndex].title);
      } else console.log('NOTE actual library has no covers yet; cover behavior is checked by the synthetic collection below.');
      await p.close();
    }
    const large = await newPage(browser,[393,852,1]); await mediaRanges(large);
    const library = structuredClone(actualLibrary);
    const seed = tracks.find(track => track.lyrics && !track.cover);
    assert(seed, 'The synthetic lyrics check needs one real original-song lyrics file.');
    const seedAlbum = actualLibrary.albums.find(album => album.id === seed.album);
    library.audioBase = path.posix.relative('/music', new URL('.', assetUrl(seed.src, 'audio')).pathname) || '.';
    library.artBase = `${path.posix.relative('/music', new URL('.', assetUrl(seedAlbum.art, 'art')).pathname) || '.'}/`;
    library.lyricsBase = path.posix.relative('/music', new URL('.', assetUrl(seed.lyrics, 'lyrics')).pathname) || '.';
    library.albums = [{ ...seedAlbum, id: 'demos-and-outtakes', title: 'Demos & Outtakes', art: path.basename(seedAlbum.art), artSmall: path.basename(seedAlbum.artSmall || seedAlbum.art) }];
    library.tracks=Array.from({length:130},(_,i)=>({...seed,id:`test-${i}`,title:`${String.fromCharCode(65+Math.floor(i/5))} Song ${String(i+1).padStart(3,'0')}`,album:'demos-and-outtakes',track:i+1,src:path.basename(seed.src),lyrics:path.basename(seed.lyrics),versionOf:'I Don’t Think of You All the Time',lyricsNote:'Album lyrics shown below. This early version may differ.',cover:false,coverOf:null,artist:i%2?'Zed Artist':'Alpha Artist',genre:i%2?'Zed Genre':'Acoustic'})).reverse();
    // Reverse alphabetical/numeric tags deliberately: JSON order is authoritative.
    library.playlists=[{id:'test-order',title:'Three songs',tracks:['test-20','test-2','test-100']}];
    await large.route('**/music/library.json',route=>route.fulfill({contentType:'application/json',body:JSON.stringify(library)}));
    await large.goto(`${base}/ipod/`);await large.waitForSelector('.menu-row');await choose(large,'Music');await choose(large,'Songs');
    assert.equal(await large.locator(`${active} .menu-row`).count(),130); await songOrder(large, library.tracks);
    assert.equal(await large.locator(`${active} .menu-row`).first().innerText(),'Z Song 130');
    await touchTurn(large,720);const selected=Number(await large.locator(`${active} .selected`).getAttribute('data-index'));assert(selected>48);assert(await large.locator('#scroll-overlay').isVisible());
    assert.equal(await large.locator('#scroll-overlay').innerText(), `${selected + 1} / 130`);
    ok('130-song collection preserves JSON order; accelerated wheel shows position/count',selected);
    await touchTurn(large,720);
    assert.equal(Number(await large.locator(`${active} .selected`).getAttribute('data-index')),129);
    assert.equal(await large.locator(`${active} .selected .row-label`).innerText(),library.tracks.at(-1).title);
    await key(large,'Enter');
    assert.equal(await large.locator('.track-count > span').first().innerText(),'130 of 130');
    ok('Touch wheel reaches the final song in the long synthetic collection');await large.waitForFunction(()=>document.querySelector('audio').currentTime>.3);assert.equal(await large.locator('audio').getAttribute('src'),assetUrl(seed.src,'audio'));ok('audioBase/artBase/lyricsBase resolve against library URL');
    assert.equal(await large.locator('.track-credit').innerText(),'Early version of I Don’t Think of You All the Time');
    const creditBox = await large.locator('.track-credit').boundingBox(), progressBox = await large.locator('.playback-progress').boundingBox();
    assert(creditBox.y + creditBox.height <= progressBox.y + .5, 'long early-version credit does not overlap progress');
    await snap(large,'phone-393x852-early-version.png');
    await key(large,'Enter',2); await lyricsView(large, { ...seed, lyricsNote: library.tracks[0].lyricsNote });
    await snap(large,'phone-393x852-early-version-note.png');
    ok('Early-version credit and separate lyrics note render, including long titles');
    await main(large); await choose(large,'Music'); await choose(large,'Playlists'); await choose(large,'All Songs'); await songOrder(large,library.tracks);
    await key(large,'Enter'); await large.locator('[data-action="next"]').click(); await large.waitForTimeout(260);
    assert.equal(await large.locator('.track-title').innerText(),library.tracks[1].title);
    ok('All Songs queue advances in collection order, not A–Z');
    await main(large); await choose(large,'Music'); await choose(large,'Albums'); await choose(large,'Demos & Outtakes'); await songOrder(large,library.tracks);
    await main(large); await choose(large,'Music'); await choose(large,'Artists');
    assert.deepEqual(await large.locator(`${active} .row-label`).allTextContents(), ['Alpha Artist','Zed Artist']);
    await choose(large,'Alpha Artist'); await choose(large,'All Songs'); await songOrder(large,library.tracks.filter(track=>track.artist==='Alpha Artist'));
    await key(large,'Enter'); await large.locator('[data-action="next"]').click(); await large.waitForTimeout(260);
    assert.equal(await large.locator('.track-title').innerText(),library.tracks.filter(track=>track.artist==='Alpha Artist')[1].title);
    await main(large); await choose(large,'Music'); await choose(large,'Genres');
    assert.deepEqual(await large.locator(`${active} .row-label`).allTextContents(), ['Acoustic','Zed Genre']);
    await choose(large,'Zed Genre'); await songOrder(large,library.tracks.filter(track=>track.genre==='Zed Genre'));
    await key(large,'Enter'); await large.locator('[data-action="next"]').click(); await large.waitForTimeout(260);
    assert.equal(await large.locator('.track-title').innerText(),library.tracks.filter(track=>track.genre==='Zed Genre')[1].title);
    ok('Albums and artist/genre song queues keep library order; category names remain A–Z');
    await main(large);await choose(large,'Music');await choose(large,'Playlists');await choose(large,'Three songs');
    await choose(large,'E Song 021');assert.equal(await large.locator('.track-count > span').first().innerText(),'1 of 3');await large.locator('[data-action="next"]').click();await large.waitForTimeout(250);assert.equal(await large.locator('.track-title').innerText(),'A Song 003');ok('Chosen playlist defines queue and next track follows playlist order');
    await large.locator('[data-action="next"]').click();await large.waitForTimeout(250);
    const lastTitle = await large.locator('.track-title').innerText();
    await large.locator('audio').evaluate(a=>{a.currentTime=a.duration-.2;});
    await large.waitForFunction(()=>document.querySelector('audio').paused&&document.querySelector('audio').ended);
    assert.equal(await large.locator('.track-title').innerText(),lastTitle);ok('Repeat Off stops at the real end of the queue');
    await main(large);await choose(large,'Settings');await choose(large,'Repeat');await choose(large,'Repeat');await main(large);await choose(large,'Now Playing');await key(large,' ');
    await large.waitForFunction(()=>document.querySelector('audio').currentTime>.1);
    await large.locator('audio').evaluate(a=>{a.currentTime=a.duration-.2;});
    await large.waitForFunction(()=>document.querySelector('audio').currentTime<2&&!document.querySelector('audio').paused);
    assert.equal(await large.locator('.track-title').innerText(),lastTitle);ok('Repeat One restarts the same real MP3 at its end');
    await main(large);await choose(large,'Settings');await choose(large,'Repeat');await choose(large,'Shuffle');await main(large);await choose(large,'Now Playing');
    const shuffled = [await large.locator('.track-title').innerText()];
    for(let i=0;i<2;i++){await large.locator('[data-action="next"]').click();await large.waitForTimeout(250);shuffled.push(await large.locator('.track-title').innerText());}
    assert.equal(new Set(shuffled).size,3);ok('Shuffle keeps the chosen queue with no duplicate/missing tracks');
    await large.close();
    const coverPage=await newPage(browser,[393,852,1]); await mediaRanges(coverPage);
    const coverLibrary=structuredClone(library);
    coverLibrary.tracks=[{...library.tracks[0],cover:true,coverOf:'Original Artist',versionOf:null,lyricsNote:null}];
    let coverLyricRequests=0;
    await coverPage.route('**/music/library.json',route=>route.fulfill({contentType:'application/json',body:JSON.stringify(coverLibrary)}));
    await coverPage.route(/\.txt(?:\?.*)?$/,route=>{coverLyricRequests++;return route.fulfill({body:'Cover lyrics must never appear'});});
    await coverPage.goto(`${base}/ipod/`); await coverPage.waitForSelector('.menu-row'); await choose(coverPage,'Music'); await choose(coverPage,'Songs'); await key(coverPage,'Enter');
    assert.equal(await coverPage.locator('.track-credit').innerText(),'Original Artist cover');
    assert.equal(await coverPage.locator('.now-art').getAttribute('src'),assetUrl(coverLibrary.albums[0].artSmall,'art',coverLibrary));
    await snap(coverPage,'phone-393x852-cover-credit.png');
    await key(coverPage,'Enter',2);
    assert.equal(await coverPage.locator('.lyrics-text').innerText(),'Original Artist cover. Lyrics are not included for covers.');
    assert.equal(coverLyricRequests,0, 'even a cover with an accidental lyrics path must never fetch it');
    assert(await coverPage.locator('.lyrics-note').isHidden());
    ok('Cover original-artist credit and collection art; no lyrics even with an accidental lyrics path'); await coverPage.close();
    const idle=await newPage(browser,[360,800,1]);await idle.clock.install();await idle.goto(`${base}/ipod/`);await idle.waitForSelector('.menu-row');await idle.clock.runFor(31000);assert(await idle.locator('#ipod').evaluate(e=>e.classList.contains('is-dim')));await idle.locator('[data-action="select"]').click();assert(!await idle.locator('#ipod').evaluate(e=>e.classList.contains('is-dim')));ok('Backlight dims after 30 seconds and wakes');await idle.close();
    await browser.close();browser=null;
    assert.deepEqual(errors,[]);ok('No browser console errors or uncaught exceptions');
    fs.writeFileSync(path.join(out,'test-results.json'),JSON.stringify({date:new Date().toISOString(),results,errors},null,2));
  } finally { if(browser) await browser.close(); }
})().catch(error=>{console.error(error);fs.writeFileSync(path.join(out,'test-failure.txt'),error.stack);process.exit(1)});
