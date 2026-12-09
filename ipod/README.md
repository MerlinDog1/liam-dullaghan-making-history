# Demos & Outtakes — pocket player

A standalone, dependency-free player for Liam Dullaghan's demos, early versions
and live cuts, linked from the Making History album site. Open
`/ipod/` from the site root. No framework, build step, CDN, analytics, cookies,
remote font loading or Apple logo. The device is drawn in CSS and tiny inline SVGs.

## Files and integration

- `index.html`: empty `.desk-scene` first in the body, then `main.stage > #ipod.ipod`;
  one native `<audio preload="metadata">` outside the visible device.
- `player.css`: white 5th-generation polycarbonate body, chrome edge, matte wheel,
  LCD, phone stage, black and silver finishes, monochrome display.
- `player.js`: library reader, menu stack, wheel input, queues, playback, photos,
  video, lyrics, clock, settings and Media Session.
- `fonts/`: two self-hosted OFL font files and complete licenses, below.
- `icons/`, `manifest.webmanifest`: standalone Home Screen installation assets.
- `tests/browser-check.cjs`, `tests/webkit-check.cjs`: independent real-browser
  checks; not loaded by the page. `tests/desk-integration-check.cjs` checks the
  player on the desk scene and that phones never load the desk.
- `desk/`: the desktop scene (see `desk/INTEGRATION.md`). A small inline loader
  at the end of `index.html` adds `desk/desk.css` and `desk/desk.js` only when
  `(min-width: 1024px) and (min-aspect-ratio: 4/3) and (hover: hover)` matches.
- The album page links here from the "Demos & outtakes" block above Lyrics
  (`#player` in the root `index.html`, thumbnail `assets/player-thumb.webp`).

The device width is **only** `--ipod-w`, defined by the phone stage. Its height is
`width × 103.5 / 61.8`. All device dimensions derive from `--u: --ipod-w / 100`,
percentages or viewBox-relative SVGs. Desktop CSS can set `--ipod-w` on `.ipod`
and position the entire device without changing any internal layout. The empty
`.desk-scene` has no styling in this stylesheet.

`window` emits `CustomEvent('ipod:state')` on initial load, track changes, play and
pause. `event.detail` is `{ playing: boolean, track: object|null, position: seconds }`.
`track` is a copy of the library track; paths remain library-relative. This event
is intentionally **not** an animation-frame progress feed. All audio ownership
stays with this page's one audio element.

## Controls

| Control | Action |
| --- | --- |
| Rotate finger / drag mouse around wheel | Move selection; roughly 15° per step |
| Long continuous rotation on a long list | Accelerated scrolling; selected position / total overlay |
| Mouse wheel over click wheel | Rotate |
| Centre / Enter | Select; in Now Playing: artwork → scrubber → lyrics → artwork |
| MENU / Escape / Backspace | Back one screen |
| Play/pause / Space | Play/pause; starts the selected song in song lists |
| Previous / next | Previous/next song; previous restarts after 3 seconds |
| Hold previous / next | Rewind / fast-forward, accelerating after 3 seconds |
| Hold play/pause for 2 seconds | Pause playback and sleep the screen |
| Touch after sleep | Wake, without executing that wheel-button action |
| Arrow keys | Rotate in either direction |
| Wheel in artwork view | Volume overlay (see iOS note below) |
| Wheel in scrubber view | Seek in 2-second increments |
| Wheel in lyrics view | Scroll lyrics |
| Wheel or previous/next in Photos | Previous/next photo |
| Centre or play/pause in Photos | Start/stop the 5-second slideshow |
| Centre or play/pause in Videos | Play/pause the in-screen video |

The LCD menus can also be tapped directly. Native keyboard focus and button labels
support assistive technologies; menu selection is announced. Reduced-motion
preferences stop the Ken Burns pan and screen slides. The page does not scroll,
select text, zoom via gestures or open long-press callouts. Wheel touch input is
captured, processed by angular accumulation and painted via requestAnimationFrame.

## Library

`../music/library.json` is fetched once on startup (`cache: no-cache`). Schema 1
requires arrays `tracks` and `albums`; `playlists` is optional. The entire library
is data-driven: no song title or count is hard-coded in the player. Music contains
Playlists, Artists, Albums, Songs and Genres. Empty categories show `No songs yet`.
An `All Songs` playlist is always available. The collection is one album:
`demos-and-outtakes`, titled `Demos & Outtakes`. Its JSON `tracks` array is the
listening order: early Making History versions first, then the remaining demos,
outtakes and live cuts. Albums show only those with playable tracks; About reports
actual playable tracks and albums, not a planned `trackCount` or fixed song count.

Track fields used: `id`, `title`, `artist`, `album`, `duration`,
`src`, `lyrics`, `genre`, `versionOf`, `cover`, `coverOf`, `lyricsNote`. Now Playing
shows `versionOf` as **Early version of <title>**. For a cover (`cover: true`),
`coverOf` credits the original artist as **<artist> cover**, while the collection
art and performer remain unchanged. Additional fields pass through in state events.
Album fields used: `id`, `title`, `artist`, `art`, `artSmall`. Playlist fields:
`id`, `title`, `tracks` (ordered IDs). Songs, All Songs, albums and artist/genre
song lists preserve the JSON collection order; artist/genre category names remain
locale-aware A–Z. The array is authoritative: `track` and `disc` do not re-sort it.
Explicit playlists preserve their ID order. Selecting a track builds
the queue from **that list**, not from the entire library. Missing playlist IDs
are omitted. Shuffle uses Fisher–Yates; selecting a song in shuffle starts with
that song. Repeat supports Off, All and One; explicit next wraps the queue, while
an un-repeated queue stops naturally at its end.

By default, `src`, `art`/`artSmall` and `lyrics` resolve against the **JSON URL**,
not this HTML page. Optional top-level `audioBase`, `artBase`, `lyricsBase` are
resolved against the JSON URL, then used as directory bases for their respective
files. A missing trailing slash on an explicit base is normalised. For example,
`audioBase: "audio"` plus `src: "song.mp3"` resolves to `/music/audio/song.mp3`.
Absolute URLs also work. Out of the box, every request is same-origin. A deliberate
remote lyrics base would need CORS; no remote service is configured here.

Lyrics are plain UTF-8 text, fetched only on opening the lyrics screen, inserted
with textContent and cached for the current page lifetime. A track's `lyricsNote`
appears above the words in its own styled paragraph, not inside the lyric text.
Cover lyrics are never fetched or shown, even if a cover accidentally has a
`lyrics` path; the lyrics screen shows the cover credit and a short explanation.
Art uses the small cover in the LCD and both cover sizes for Media Session. Photos are the eight existing
`../assets/album-studio-N.jpg` images, loaded one at a time. Videos uses only the
already-public Pat Fish demo and poster. No media is duplicated under `ipod/`.

## Settings and saved state

Settings: About, Clicker, Backlight (30 seconds / Always on), Shuffle, Repeat,
Finish / Theme. Finishes are White and Black 5th-generation-style plastic, plus
Silver Classic-style anodised aluminium. OG switches the LCD to green monochrome.
The physical proportions remain the specified 5th-generation dimensions for all
finishes. Battery level and charging use `navigator.getBattery()` where available;
otherwise the indicator is full. The backlight dims after 30 seconds without input.

Only one localStorage key is used, `making-history-player-v1`, containing:

```json
{
  "theme": { "finish": "white", "display": "color" },
  "clicker": true,
  "lastTrack": "track-id",
  "position": 12.3
}
```

The last track/position restores **paused**; there is no surprise autoplay. Position
is saved every five seconds, on play/pause, visibility change and pagehide. Queue,
shuffle, repeat, backlight and volume are deliberately not persisted. Blocked or
unavailable localStorage does not prevent playback.

## Native media, iOS and feedback

The audio stays an ordinary HTMLMediaElement. `play()` is called directly from the
user's select/play gesture; there is no asynchronous fetch before it. The first
wheel gesture also unlocks the separate clicker AudioContext where supported. The
track is **never** routed through Web Audio, nor downloaded as a Blob before play.
Nothing pauses music on visibilitychange, so native background/lock-screen playback
can continue. Media Session supplies title, artist, album, artwork and play, pause,
stop, previous, next, seek-to and relative-seek handlers. Lock-screen previous/next
always operate on music, even when the LCD shows Photos or Video.

On iPhone/iPad, HTMLMediaElement.volume cannot set the system volume reliably.
Turning the wheel therefore displays **Use the volume buttons**, with no fake
volume meter. Other platforms get a functional native element volume slider.
Clicker feedback is a short, synthesised, high-pass-filtered noise tick, not a
copied recording. Android vibration uses navigator.vibrate. The iOS 18 checkbox
switch haptic workaround is intentionally not used: it is a nonportable side effect
rather than an API. iPhone has sound feedback but no promised haptic feedback.

The optional video is native, plays inline within the LCD and pauses music. Leaving
its screen pauses it. A real iPhone lock-screen/background session and actual
hardware vibration/battery still need a physical-device check; WebKit emulation
is not proof of those OS integrations.

## Fonts and visual reference

Both bundled fonts are unmodified Google Fonts-distributed Latin WOFF2 variable
files. No Apple system font is copied.

- **Source Sans 3**, Adobe, Copyright 2010–2020 Adobe; Reserved Font Name `Source`;
  **SIL Open Font License 1.1**. A humanist, Myriad-like sans for the colour LCD.
  Source: <https://github.com/google/fonts/tree/main/ofl/sourcesans3>.
  Full license: `fonts/source-sans-3-OFL.txt`.
- **Pixelify Sans**, Copyright 2021 The Pixelify Sans Project Authors;
  **SIL Open Font License 1.1**. A free proportional pixel-font substitute for the
  Chicago-style OG interface, **not the original Chicago typeface**.
  Source: <https://github.com/google/fonts/tree/main/ofl/pixelifysans> and
  <https://github.com/eifetx/Pixelify-Sans>.
  Full license: `fonts/pixelify-sans-OFL.txt`.

Physical proportions, black screen lip, wheel/body ratio and white plastic were
checked against Stahlkocher's photo on Wikimedia Commons:
<https://commons.wikimedia.org/wiki/File:Ipod_5th_Generation_white.jpg>.
The reference photograph is not shipped in this site; all hardware here is CSS/SVG.
The UI intentionally blends the 5th-generation shell with the requested
6th-generation split-menu software. The word `iPod` appears on-screen only in the
root title bar. This is an independent, nostalgic music-player interface.

## Preview and checks

From the repository root, run the required basic preview:

```sh
python3 -m http.server 4291 --bind 127.0.0.1
```

Open `http://127.0.0.1:4291/ipod/` (not a server started inside `ipod/`).
The browser check uses the existing playwright-core installation and Chrome; no
npm install is required. WebKit is taken from the Playwright cache.

```sh
free -m  # keep at least 2 GiB available before browsers
node ipod/tests/browser-check.cjs
node ipod/tests/webkit-check.cjs
PLAYER_BASE=http://127.0.0.1:4291 node ipod/tests/desk-integration-check.cjs
```

Optional environment variables: `PLAYWRIGHT_CORE`, `CHROME_BIN`, `PLAYER_BASE`,
`PLAYER_SCREENSHOTS`. The checks close their browsers, write JSON result reports,
and captures phone screenshots at 393×852 @3x, 375×667 and 360×800, plus WebKit.
It exercises touch rotation, advancing native audio, seeking, lyrics, themes,
photos/video/clock, settings, sleep/wake, persistence, dimming, library bases,
130-song acceleration, collection/playlist order, artist/genre queues, early-version
credits, separate lyrics notes, cover credits without lyrics, actual About counts,
end-of-queue/Repeat One and shuffle, and fails on console errors.

All three browser scripts read the checked-out `music/library.json` through
`tests/library-fixture.cjs`; no song name, audio filename or total is assumed. The
real-library checks reach the final song with the wheel and play the first song
(with its early-version note when present). The synthetic 130-song collection uses
real audio/lyrics bytes to independently check nonalphabetical ordering and cover
lyrics suppression, even when working with the older one-song library. Re-run the
suites after the final collection is integrated; old-library results alone do not
prove the imported tracks. `PLAYER_SCREENSHOTS` should point at a task-specific
output directory to avoid overwriting earlier evidence.

**Local HTTP limitation:** Python's standard SimpleHTTPServer does not implement
byte ranges. Chromium reports the MP3's seekable range as `[0,0]`, even after the
whole file is buffered, so seeking/restoring resets it to zero on that bare server.
The test proves basic playback against the unmodified server, and uses a
browser-request fixture serving the **same real MP3 bytes** with HTTP 206 Range
headers for seeking/restoring and WebKit checks. Chromium also proves playback
against the unmodified Python server. No application playback is mocked.
Production/static preview hosting must provide correct HTTP byte-range support
for reliable seeks and Safari playback. A read-only Range request to the existing
public demo video on this GitHub Pages site returned HTTP 206 on 4 November 2026. The player itself does not add a heavyweight
Blob-fetch workaround or an audio backend.

Home Screen installation uses the manifest and apple-touch-icon. There is no
service worker or offline cache: the first open and music playback need a network
connection. Serving over HTTPS is recommended for Home Screen and Media Session
features. No publishing, audio upload or deployment is part of this directory.

On this VPS the cached WebKit initially lacked Linux MP3 decoders (its
`canPlayType('audio/mpeg')` returned an empty string). The browser was tested using
Ubuntu's `gstreamer1.0-plugins-base`, `gstreamer1.0-plugins-good` and
`gstreamer1.0-libav` packages **extracted locally**, with `GST_PLUGIN_PATH` pointing
to their `usr/lib/x86_64-linux-gnu/gstreamer-1.0` directory and `GST_REGISTRY` to a
local file. No system package or service was changed. These are test-browser
dependencies only, never player/runtime dependencies. A standard desktop browser
or iPhone already supplies its own MP3 decoder.
