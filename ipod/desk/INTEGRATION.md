# Demos & Outtakes — desktop desk scene

Drop-in enhancement for the **same interactive iPod**, on a desktop/laptop only.
No framework, build step, CDN, font request, animation loop or audio dependency.
The photographic set is decorative and never intercepts pointer/keyboard input.
The player is **Demos & Outtakes**. The authentic Making History cover, session
photos and anniversary ticket stay album memorabilia; their captions still name
the album, not the audio collection.

## Exact integration in `ipod/index.html`

Keep the agreed first child of `<body>`:

```html
<div class="desk-scene" aria-hidden="true"></div>
```

Keep the device as a **direct child** of the stage:

```html
<main class="stage">
  <div class="ipod" id="ipod">…the existing device…</div>
</main>
```

Add this just before `</body>`, after the device markup. Do **not** also add
unconditional links, preloads or script tags for the desk files. This loader
is deliberate: on an initial phone load, even the desk CSS/JS stays off the wire.

```html
<script>
  (() => {
    const desktop = matchMedia('(min-width: 1024px) and (min-aspect-ratio: 4/3) and (hover: hover)');
    let started = false;
    function loadDesk() {
      if (!desktop.matches || started) return;
      started = true;
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = './desk/desk.css';
      css.onload = () => {
        const js = document.createElement('script');
        js.src = './desk/desk.js';
        document.head.append(js);
      };
      document.head.append(css);
    }
    desktop.addEventListener('change', loadDesk);
    loadDesk();
  })();
</script>
```

Copy/cherry-pick this whole `ipod/desk/` directory. The live files are
`desk.css`, `desk.js`, and `images/`; the harness/docs/source scripts are for
review and maintenance, not required by the running page.

## Device assumptions and positioning

- The face width responds to `--ipod-w`; height is width × `103.5 / 61.8`.
- Desktop width is 22% of the photographic canvas: about **313 / 352 / 422 /
  563 CSS px** at the four review sizes. The canvas has a 16:9 crop; 16:10
  screens crop its sides. A 45vh width cap keeps ultrawide displays usable.
  The iPod remains fully on screen at all four sizes.
- Only `.stage` layout and the **outer** `.ipod` position, rotation and
  drop-shadow change. Device internals, click targets, fonts, screen rendering,
  player state and audio code are untouched. No `ipod:state` listener is needed.
- The iPod has a gentle −6° rotation and contact shadow. Keep other page UI
  (back link, help, track tools) outside the stage or position it independently.
- The plug follows the top edge at runtime, including the CSS transform.
  It uses the external `--desk-jack-x` variable, default **0.16** (16% of body
  width from the left). If the finished device's jack differs, set this in
  the device/page CSS; no internal element selector is required:

  ```css
  .ipod { --desk-jack-x: .16; }
  ```

- Resizing to a phone/tall/touch-only layout removes the scene DOM and
  `desk-active` class. Resizing back reconstructs it once. A `ResizeObserver`
  updates the short SVG cable only when geometry changes; no timers run.
- The entire scene has `aria-hidden="true"`, empty image alternatives,
  `pointer-events: none`, and no links or focusable content.

## What is in the scene

The generated unbranded wooden desk includes the edge of a translucent Bondi
Blue CRT, its wired puck mouse, round-head white wired earbuds, a blank-keypad
early-2000s phone, a USB stick, a coffee ring and a pen. There is no generated
lettering or manufacturer logo. The album memorabilia is layered on top:

- A reflective, ridged-spine CD jewel case and booklet use the **Demos & Outtakes cover**
  from `music/art/demos-and-outtakes-600.jpg`, rendered from the cassette J-card master.
- Three prints use `assets/album-studio-1.jpg`, `album-studio-2.jpg` and
  `album-studio-6.jpg`; the lower/upper prints deliberately overlap.
- Real Q and Sunday Express press artwork uses the supplied review scans.
  Their original publication mastheads remain part of those authentic assets.
- The ticket is real HTML text: Making History 15th anniversary show,
  **Sunday 20 December 2026**, **Upstairs at V and B, Northampton**, **sold out**.

## Weight and formats

The base has 1280×720, 1920×1080 and 2560×1440 WebP **and JPEG** versions.
`picture`/`srcset` chooses one base, not every size. All overlaid photos also
have WebP + JPEG fallbacks. No AVIF decoder or script dependency is needed.

The 1920 base is **319,724 bytes WebP / 409,931 bytes JPEG**. The full scene
including its overlay images, CSS and JS is approximately **0.642 MB** at
1920×1080, and **0.861 MB** at 2560×1440 in Chrome at DPR 1; well under the
1.5 MB target. The all-JPEG image set at 1920 totals 803,788 bytes before CSS/JS.
On a high-DPI 1920 screen, even the 2560 variant keeps the scene under 1 MB.
Exact asset dimensions and file sizes: `asset-sizes.json`.

## Review and repeatable checks

From the worktree root:

```sh
python3 -m http.server 4186 --bind 127.0.0.1
```

Open `http://127.0.0.1:4186/ipod/desk/preview.html`. It is a noindex review
harness with a proportion-correct white placeholder device, screen and wheel.
It does not import or substitute for the real player's implementation.

After checking `free -m` (keep at least 2 GiB available):

```sh
cody-job -- node ipod/desk/source/check_scene.mjs
node --check ipod/desk/desk.js
git diff --check
```

The browser script uses the requested `playwright-core` installation and
`/usr/bin/google-chrome`. Override `PLAYWRIGHT_CORE` to run it elsewhere.
It explicitly decodes every image and waits for two paint frames before
capture, and checks image/JS/network
errors, viewport containment, horizontal overflow, 1920 transfer weight, and
desktop → phone → desktop cleanup/recreation. The phone uses touch/mobile
emulation, with a fresh context and an actual network log.

Evidence is outside the repository, at:

```text
test-output/desk/   (local only, not committed)
  desktop-1280x800.png
  desktop-1440x900.png
  desktop-1920x1080.png
  desktop-2560x1440.png
  phone-390x844.png
  browser-checks.json
```

Extra edge-layout captures cover 1024×768 and 3440×1440. The phone check
downloaded **zero desk CSS, JavaScript or images**, and had
no desk DOM. All four desktop compositions and the phone were visually
inspected; the same suite checks resize round-trips.

## Generation provenance / budget

Two manually reviewed calls, **one sequential stream**, no automatic retries:

| Call | Model / size | Result | Estimated USD |
| --- | --- | --- | ---: |
| `scene-01` | Vertex `gemini-3-pro-image`, 2K, 16:9 | Original desk composition | 0.141238 |
| `scene-02` | Same; edit using scene-01 | Remove phone lettering and loose plug | 0.140738 |
| **Total** | **2 of maximum 8 calls** | **Final base = scene-02** | **0.281976** |

These are model-rate estimates from returned token usage, **not a billing
receipt**; budget was USD 2. Credentials were used only to obtain a temporary
Vertex bearer token in memory; no credential is written to the repo/logs.
`source/generations.jsonl` records every call, prompt, usage, duration and
estimated cost. Original generated PNGs remain in the evidence directory;
only optimized web assets are committed. The approved base is centre-cropped
to exact 16:9 (the model returned 2752×1536), then resized with Pillow.

To rebuild image derivatives, not to regenerate images:

```sh
cody-job -- python3 ipod/desk/source/prepare_assets.py /path/to/scene-02.png
```

## Integrated (4 November 2026)

- `ipod/index.html` now carries the conditional loader above; the commented
  placeholders are gone. The device keeps `--desk-jack-x` at the default `.16`.
- **Lead hand-over.** In scene-02 the photographed lead stopped just above the
  jack, which forced the drawn lead into a sharp V. `source/trim_lead.py` removes
  the last part of the photographed lead and its soft shadow (same wood rows
  cloned from the right, feathered), and `desk.js` now starts the drawn lead at
  `LEAD_START` on the photographed lead, follows its direction and bends it
  straight into a larger white plug (`PLUG_LENGTH` 58 scene px) with a matching
  soft shadow. No new image generation was used. Rebuild:

  ```sh
  python3 ipod/desk/source/trim_lead.py scene-02.png scene-02-trimmed.png
  python3 ipod/desk/source/prepare_assets.py scene-02-trimmed.png
  ```

- **Hint.** On the desk the device's gesture hint moves to a small caption at
  the bottom of the window and reads "Scroll or drag the wheel. Click the centre."
  (phones keep "Turn the wheel. Press the centre.").
- **Check.** `ipod/tests/desk-integration-check.cjs` runs the real player on the
  desk at 1024×768, 1280×800, 1440×900, 1920×1080 and 2560×1440: no scrolling,
  device on screen, plug on the rotated jack, mouse scroll/drag/clicks, real
  opening-track MP3 playback, collection-order and final-song wheel checks,
  resize round-trip, and the phone page with zero desk requests.

## Scope / remaining integration check

No push or deployment was performed. Only `ipod/desk/` was changed.
The screenshots prove this **desk harness**, not the other helper's final
interactive device. After integration, recheck the actual page at the same
sizes (especially its jack location and any external help/back controls).
The scene is a photographic composite, with the device deliberately large
enough for mouse use; it is not a millimetre-calibrated still-life.
