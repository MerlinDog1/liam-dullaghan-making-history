# Liam Dullaghan - Making History

Static album artist landing page for the remastered release of `Making History`.

## Structure

- Desktop navigation with stream, vinyl, live, and social links.
- Mobile hamburger menu with a side panel.
- Hero using supplied typographic mask SVGs for desktop and mobile.
- Streaming links, Bandcamp CTA, vinyl interest signup, live response counter, share row, and Shakespeare Road section.
- "Play it like it’s 2011: Demos & Outtakes" block immediately after the hero/streaming links, linking to the pocket player at `/ipod/`.

## Pocket player

`/ipod/` is a click-wheel music player: the same centred iPod on phones and desktop, with no desk scene.
The player is **Demos & Outtakes**: demos, early versions and live cuts in one
collection, with early Making History versions first. Songs follow the order in
`music/library.json`; the main album site remains Making History. Add songs with
`tools/add-song.py` and check them with
`tools/check-library.py`; see `music/README.md`. Device notes: `ipod/README.md`.

## Vinyl interest list

The form posts to the Supabase project `making-history` (`pxdbewtikunsjuwmmzxi`, London). `script.js` calls `register_vinyl_interest_v2(p_email)` with the publishable key to add a lower-cased,
de-duplicated email and return `{total, number, token, existing}`. Successful registrations reveal a private numbered
test-pressing link; returning sign-ups receive their original link. The token stays in the link fragment and is never
saved in browser storage or cookies. The existing theme preference still uses localStorage.
If v2 returns HTTP 404 or `PGRST202`, the form falls back to `register_vinyl_interest(p_email)` and the original
thank-you without a gift card. Other errors do not trigger a duplicate submission. `vinyl_interest_count()` still returns the total. The public key cannot read the emails: the
`vinyl_interest` table has row-level security on, no policies and no grants. Read the list in the Supabase dashboard
(Table editor, `vinyl_interest`).

## Local Preview

```bash
python3 -m http.server 4175 --bind 127.0.0.1
```

Then open `http://127.0.0.1:4175/`. For native audio seeking, use the ranged-media QA server instead:

```bash
python3 tools/serve-preview.py 4397
```

This also binds only to `127.0.0.1`. Stop it with Ctrl+C after testing.

## Launch checks

With that server running from the repository root and Playwright installed:

```bash
python3 tools/test-music-library.py
python3 tools/check-library.py
PLAYER_BASE=http://127.0.0.1:4397 node ipod/tests/browser-check.cjs
PLAYER_BASE=http://127.0.0.1:4397 node ipod/tests/device-integration-check.cjs
PLAYER_BASE=http://127.0.0.1:4397 node ipod/tests/webkit-check.cjs
PLAYER_BASE=http://127.0.0.1:4397 node tests/launch.cjs
PLAYER_BASE=http://127.0.0.1:4397 node tests/gift-live-handoff.cjs
```

Use `PLAYWRIGHT_CORE` for the installed module and `CHROME_BIN` for Chromium when needed.
The WebKit package must match its cached browser. `QA_OUTPUT` controls the launch/gift-handoff
reports; `PLAYER_SCREENSHOTS` controls the iPod suites. Launch checks compare the 390×844
phone to `b1f4e3f`, test both homepage themes, and compare actual HTTP 206 bytes from all 85 MP3s.
The live handoff opens the existing test-pressing website but intercepts both sign-up and token
lookup, so it creates no list row and sends no email. The broader gift matrix below is fully mocked.

The `CNAME` file stays `liamdullaghan.com`. Player resources use relative paths below `/ipod/`
and `/music/`; homepage links use `/ipod/` on the custom-domain root. GitHub Pages must serve
byte ranges for reliable seeking. The library checker enforces the file and total-site size budgets.
Unlisted previews add robots meta/header directives only in the deployment copy, never in source.


## Gift-card browser checks

`tests/vinyl-gift.cjs` starts and stops its own loopback static server and intercepts every Supabase RPC.
It never creates real list entries. With Playwright and Chromium already installed, run:

```bash
PLAYWRIGHT_MODULE=/absolute/path/to/node_modules/playwright \
CHROMIUM_PATH=/absolute/path/to/chromium \
QA_OUTPUT=/absolute/path/to/qa-output \
cody-job -- node tests/vinyl-gift.cjs
```

Without these overrides it uses the local `playwright` module, its default Chromium, and `qa-output/`.
Checks cover new/existing sign-ups, server and browser validation, honeypot, both missing-v2 fallback forms,
network/server errors, malformed links, clipboard denial, reduced motion, both themes and mobile/desktop screenshots.
The script distinguishes expected HTTP failure messages in negative tests from unexpected console errors.
Preview sign-ups use the REAL vinyl list. Keep automated QA intercepted; never submit a test registration to the live backend. Do not push this preview branch to `main` before release approval.
