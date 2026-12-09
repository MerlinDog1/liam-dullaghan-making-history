# Liam Dullaghan - Making History

Static album artist landing page for the remastered release of `Making History`.

## Structure

- Desktop navigation with stream, vinyl, live, and social links.
- Mobile hamburger menu with a side panel.
- Hero using supplied typographic mask SVGs for desktop and mobile.
- Streaming links, Bandcamp CTA, vinyl interest signup, live response counter, share row, and Shakespeare Road section.
- "Demos & outtakes" block above Lyrics, linking to the pocket player at `/ipod/`.

## Pocket player

`/ipod/` is a click-wheel music player: full screen on phones, and lying on a desk scene on wide mouse screens.
The player is **Demos & Outtakes**: demos, early versions and live cuts in one
collection, with early Making History versions first. Songs follow the order in
`music/library.json`; the main album site remains Making History. Add songs with
`tools/add-song.py` and check them with
`tools/check-library.py`; see `music/README.md`. Device notes: `ipod/README.md`; desk: `ipod/desk/INTEGRATION.md`.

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

Then open `http://127.0.0.1:4175/`.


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
Live-backend testing and rollout require a disposable `cody-test-*@example.invalid` address and immediate cleanup;
see the task's `GO-LIVE.md`. Do not push this preview branch to `main` before release approval.
