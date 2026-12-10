/* Shared fixtures read the checked-out collection; never depend on a named song. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const library = JSON.parse(fs.readFileSync(path.join(root, 'music/library.json'), 'utf8'));
const tracks = library.tracks.filter(track => track.id && track.title && track.src);
assert(tracks.length, 'The browser checks need at least one playable library track.');
const firstTrack = tracks[0];
const libraryUrl = new URL('/music/library.json', process.env.PLAYER_BASE || 'http://127.0.0.1:4291');
function assetUrl(value, type, data = library) {
  const base = data[`${type}Base`];
  return new URL(value, base ? new URL(base.endsWith('/') ? base : `${base}/`, libraryUrl) : libraryUrl).href;
}
function localFile(url) { return path.join(root, decodeURIComponent(new URL(url).pathname)); }
function lyricsFor(track) {
  return track.lyrics && !track.cover ? fs.readFileSync(localFile(assetUrl(track.lyrics, 'lyrics')), 'utf8') : null;
}
// SimpleHTTPServer cannot seek: supply static-host 206 headers around the same
// real local MP3 bytes. The application still uses its native audio element.
async function mediaRanges(page) {
  await page.route(/\/music\/.*\.mp3(?:\?.*)?$/, async route => {
    const body = fs.readFileSync(localFile(route.request().url()));
    const range = route.request().headers().range?.match(/bytes=(\d+)-(\d*)/);
    const headers = { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes' };
    if (!range) return route.fulfill({ status: 200, headers, body });
    const start = Number(range[1]), end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
    if (start >= body.length) return route.fulfill({ status: 416, headers: { ...headers, 'Content-Range': `bytes */${body.length}` } });
    await route.fulfill({ status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${body.length}`, 'Content-Length': String(end - start + 1) }, body: body.subarray(start, end + 1) });
  });
}

function readCSV(filename) {
  const text = fs.readFileSync(filename, 'utf8');
  const rows = []; let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i+1] === '"') { field += '"'; i++; } else quoted = !quoted; }
    else if (c === ',' && !quoted) { row.push(field); field = ''; }
    else if (c === '\n' && !quoted) { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  const header = rows.shift();
  return rows.filter(row => row.some(Boolean)).map(row => Object.fromEntries(header.map((key,i) => [key,row[i]])));
}
function collectionContract() {
  const catalog = readCSV(path.join(root, 'music/catalog/demos-and-outtakes.csv'));
  assert.equal(catalog.filter(row => row.reverbnationId).length, 85, 'all 85 ReverbNation entries are loaded');
  assert.equal(tracks.length, 87, '85 ReverbNation entries plus 2 early versions supplied by Liam (10 Dec 2026)');
  assert.deepEqual(tracks.map(t => t.id), catalog.map(row => row.slug), 'JSON follows the reviewed catalogue');
  assert.deepEqual(tracks.map(t => t.track), tracks.map((_,i) => i+1), 'collection numbering is consecutive');
  const album = readCSV(path.join(root, 'music/catalog/making-history.csv'));
  const order = new Map(album.map(row => [row.title,Number(row.number)]));
  const early = tracks.filter(track => track.versionOf);
  assert.deepEqual(tracks.slice(0,early.length).map(t=>t.id),early.map(t=>t.id), 'all early versions form the front block');
  const albumOrder = early.map(t=>order.get(t.versionOf));
  assert(albumOrder.every(Number.isFinite), 'every early version names a real album song');
  assert.deepEqual(albumOrder,[...albumOrder].sort((a,b)=>a-b), 'early versions are in Making History track order');
  assert(early.every(t=>t.lyrics && t.lyricsNote==='Album lyrics. This early version may differ.'));
  const rest = catalog.slice(early.length).map(row=>Number(row.pageIndex));
  assert.deepEqual(rest,[...rest].sort((a,b)=>a-b), 'all remaining songs retain ReverbNation order');
  const live = tracks.filter(t=>t.kind==='live');
  assert.deepEqual(live.map(t=>t.title),Array.from({length:9},(_,i)=>`Live in Oslo Part ${i+1}`));
  const liveStart=tracks.indexOf(live[0]); assert.deepEqual(tracks.slice(liveStart,liveStart+9).map(t=>t.id),live.map(t=>t.id));
  assert(tracks.filter(t=>t.cover).every(t=>t.coverOf && !t.lyrics), 'covers have credits but never lyric files');
  assert.equal(library.albums.length,1); assert.equal(library.albums[0].title,'Demos & Outtakes');
  return { songs:tracks.length, earlyVersions:early.length, albumOrder, liveParts:live.length };
}

module.exports = { library, tracks, firstTrack, assetUrl, lyricsFor, mediaRanges, collectionContract };
