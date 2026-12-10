# Music library

The iPod player reads [library.json](library.json). Only tracks listed in that
file appear in the player; the catalogue and lyric files do not create playable
tracks. The player is **Demos & Outtakes**, not the Making History album.
Its catalogue preserves the owner’s chosen order: confirmed album early versions
first in album track order, then the ReverbNation page order, with Live in Oslo
parts 1–9 together. There are no placeholder recordings or album masters here.

The 2025 album recording of What If We Win is deliberately absent. The Making
History catalogue and all 16 approved album lyric files remain for reference;
early versions show “Album lyrics. This early version may differ.” Covers have
credits but no lyrics. ReverbNation flags no lyric text on any of these 85 entries.

The provenance, ordering, title-correction and audio-verification notes for this
collection are kept with the private build files, outside this repository.

## Requirements

Run from the repository root with Python 3.10+, `ffmpeg` (including the
`libmp3lame` encoder) and `ffprobe` on PATH. Importing cover artwork also needs
[Pillow](https://python-pillow.org/); the rest uses Python's standard library.
On Ubuntu these are available as `python3`, `ffmpeg` and `python3-pil`.
No Python packages are needed for ordinary additions to this collection.

Keep full-resolution audio masters **outside this repository**. The importer
reads the source in place and writes only MP3 playback files. WAV, FLAC,
AIFF/AIF, MP3 and M4A inputs are accepted. MP3 audio at **192 kbps or below**
is remuxed with `-c:a copy`: its compressed audio frames, sample rate and
channels stay unchanged, avoiding another lossy encode. The audio-stream
bitrate from ffprobe decides this, with up to **193,000 bit/s** allowed for
nominal 192 kbps frame-padding/measurement tolerance; embedded art does not
inflate that decision. Lower-bitrate CBR and VBR MP3s are not upsampled.

Higher-bitrate MP3s, MP3s with an unknown bitrate, and all other input codecs
(including lossless sources and AAC/M4A) encode to **192 kbps CBR, 44.1 kHz
MP3**. Both paths strip old tags, chapters and embedded artwork and write our
title, artist, album and track/count tags (plus ffmpeg's own encoder tag).
The dry-run/import output identifies the chosen path for each file. Sources
are never modified. Lossless masters are still preferable when available.

## Rebuild Demos & Outtakes

The reviewed [catalogue](catalog/demos-and-outtakes.csv) is authoritative. It
records position, ReverbNation ID, displayed title, unique slug, kind, album-song
mapping, cover credit and lyric file. Raw downloads and their checksummed manifest
stay outside Git, in the private `output/ld-reverbnation-20261104/raw/` directory.

```bash
python3 tools/import-demos.py --manifest ~/workspace/output/ld-reverbnation-20261104/raw/manifest.json
python3 tools/check-library.py
```

The wrapper verifies every source hash, builds a numbered input batch, invokes
`add-song.py`, creates the three playlists and checks the complete staged library
before updating the repository. It never uploads anything. The raw manifest
points to verified originals, official stream fallbacks or structurally repaired
copies; each original is retained unchanged. No transcript is required to rebuild.

To replace one already-reviewed recording, use its **collection** position:

```bash
python3 tools/add-song.py --catalog demos-and-outtakes --track 1 --replace /private/hey-romeo.mp3 --dry-run
python3 tools/add-song.py --catalog demos-and-outtakes --track 1 --replace /private/hey-romeo.mp3
```

`--dry-run` probes and validates but does not encode, remux or write files.
Duplicate IDs are refused unless `--replace` is supplied. Replacement preserves
the ID, filename and original `added` date. Output duration is measured with
ffprobe; MP3 frame padding can cause tiny differences from the source duration.

The historical `making-history.csv` is **not** the player collection. Importing
album masters into this demo player is not part of this workflow.

## Add a folder / batch

Use tagged files or filenames beginning with their catalogue numbers, such as
`001 Hey Romeo.mp3` and `002 New Barcelona.mp3`:

```bash
python3 tools/add-song.py --catalog demos-and-outtakes ~/Masters/new-deliveries/ --dry-run
python3 tools/add-song.py --catalog demos-and-outtakes ~/Masters/new-deliveries/
```

Folders are non-recursive unless `--recursive` is added. Unsupported files in
folders are ignored. A catalogue matches the track tag/leading filename number,
or an exact slug/title when there is no number. There is no fuzzy matching.

The whole batch is checked before preparing audio. Any duplicate aborts the whole
batch. Keep already-imported songs out of the delivery folder, or deliberately
use `--replace` to update them. `--track`, `--id`, `--title` and
`--lyrics` describe one song and cannot be applied to a multi-file batch.

Without a catalogue, track tags supply the metadata:

```bash
python3 tools/add-song.py ~/Masters/tagged-new-album/ --art ~/Covers/new-album.jpg
```

For a batch, each file needs its own track tag or numbered filename. Album
names/artist tags can vary, but a shared `--art` applies to every album created
in that invocation; import separately when covers differ.

## Add a new album / individual song

New albums are created when needed. Supply a cover when creating one:

```bash
python3 tools/add-song.py ~/Masters/new-song.wav \
  --title "New Song" --artist "Liam Dullaghan" \
  --album "Another Album" --track 1 --track-count 12 \
  --year 2027 --original-year 2027 --edition "Studio album" \
  --genre "Singer/Songwriter" --clean \
  --art ~/Covers/another-album.jpg --lyrics ~/Lyrics/new-song.txt
```

Then add more songs using `--album another-album`; existing artist/genre/art
are reused. `--album-id` can distinguish releases with the same name.
`--album-artist` handles compilation artists. Optional `--composer`,
`--disc`, `--explicit` and `--added YYYY-MM-DD` are available. Use
`python3 tools/add-song.py --help` for all flags.

Metadata priority is **flags → catalogue row → file tags → existing
track/album values → defaults**. Artist and album must be known. The fallback
title is the filename without its leading number; disc defaults to 1, an
un-numbered single file to track 1, genre to `Unknown`, and explicit to false.
Check those values before publishing. Unknown album years are stored as
`null`, not invented; unknown edition is an empty string. A new album's
original year defaults to its release year if given. Per-song years are
optional and omitted when unknown; a catalogue does not need a `year` column.

Track ids are title slugs (apostrophes removed, `&` becomes `and`, other
separators become hyphens). They are unique across the library: supply
`--id another-album-new-song` when two different recordings share a title.
`--replace` updates a matching id; it does not silently replace a different
id occupying the same album/disc/track slot.

Album `trackCount` is the intended full release length, not the number of
recordings uploaded so far. It is inferred from a tag such as `3/12`, or grows
to cover registered track numbers/counts. Set `--track-count` explicitly for
partial releases or multidisc albums. Existing album title/genre are preserved;
explicit edition/year/original-year/album-artist edits and cover replacement
are applied with `--replace`. For other album-level corrections, edit the JSON
and rerun the checker.

Covers become square 600 px and 300 px progressive JPEGs, quality 88, with
Lanczos resizing. Non-square covers are centre-cropped; provide a square source
to preserve all of it. Source image metadata is not carried over. Lyric files
are copied as UTF-8 plain text.

### A catalogue for another album

Use [catalog/making-history.csv](catalog/making-history.csv) as an example.
Required columns are **`number,title,slug`**, or **`position,title,slug`**.
Numbers are positive integers, unique across the catalogue; slugs are unique
too. `position` can supply the number when `number` is absent/blank. If both
are present, `number` selects the row and sets the album track number, while
`position` is separately preserved as a numeric ordering hint in the library.

`explicit`, `genre` and `lyrics` are optional. Explicit accepts true/false or
yes/no; blank/missing cells use the normal metadata fallback. Lyric paths are
relative to the **music/library.json directory**, not the CSV directory.
Leave lyrics blank if unavailable; lyric notes never create a lyric file.

Put `my-album.csv` in `music/catalog/` and pass `--catalog my-album`, or
pass a full CSV path. Its filename stem selects the album unless `--album`
overrides it. Optional per-row columns are `artist`, `album`, `album_id`,
`album_title`, `album_artist`, `disc`, `track_count`, `edition`, `year`,
`original_year` and `composer`. Album fields initialise a new album; they do
not silently rewrite an existing album. Provide `--art` for a new album.

Additional optional catalogue columns are stored on each track in
`library.json` with their exact camelCase names:

| Column | JSON type | Meaning |
| --- | --- | --- |
| `position` | positive integer | Explicit ordering hint; also a fallback for `number`. |
| `kind` | string | Recording label, such as `demo`, `outtake` or `cover`. |
| `versionOf` | string | Song title/id this recording is a version of. |
| `coverOf` | string | Original song/artist credit; automatically sets `cover: true`. |
| `cover` | boolean | Optional explicit cover flag; a non-empty `coverOf` always wins. |
| `lyricsNote` | string | Explanation shown alongside/without lyrics. |
| `reverbnationId` | string | Source identifier, preserved as text (including leading zeroes). |

Empty optional cells do not add fields or clear existing metadata during
replacement. These recording details are manifest metadata, not extra ID3
tags. `versionOf`/`coverOf` are descriptive text, not required references to
other playable library tracks. For example, a minimal extended header is:

```csv
position,album,artist,title,slug,kind,versionOf,coverOf,lyrics,lyricsNote,reverbnationId
```

## Playlists

Create a playlist, or append to it, while importing:

```bash
python3 tools/add-song.py --catalog making-history --track 1 \
  --playlist "Liam's favourites" ~/Masters/Radio-Verona.wav
```

Add existing tracks without touching the audio:

```bash
python3 tools/add-song.py --playlist "Liam's favourites" \
  --playlist-track what-if-we-win
```

Repeat `--playlist-track` to append more ids, or `--playlist` to target
multiple playlists. Unknown ids fail; repeated ids are kept only once.
Playlist order follows append order, independent of the library's album/disc/
track/title sort. To reorder or remove playlist entries, edit its `tracks`
array in `library.json`, then run the checker.

## Files, validation and publication

- `audio/<track-id>.mp3`: playback copies only (remuxed or encoded, never masters).
- `art/<album-id>-600.jpg` and `-300.jpg`: album covers.
- `lyrics/<track-id>.txt`: UTF-8 lyrics, including songs awaiting audio.
- `catalog/*.csv`: upload metadata; not a source of playable tracks.
- `library.json`: schema 1; all asset URLs resolve relative to this file.
- `audioBase`, `artBase`, `lyricsBase`: optional directory URLs ending in
  `/`, resolved relative to the JSON URL before each asset path.

```bash
python3 tools/check-library.py
git diff --stat
git diff -- music/library.json
```

The checker validates types, unique ids, album/playlist references, track slots,
dates, optional recording metadata and existing files. Audio must be MP3 at
192 kbps or below (the same 193 kbps tolerance as the importer), at a valid
MP3 sample rate from 8–48 kHz; copied sources keep their original rate.
Durations must match ffprobe within ±0.5 seconds. Covers must be correctly sized
JPEGs; all local lyric files must be UTF-8, even for songs awaiting audio. It reports total
referenced media, total local site size and the five largest files. Use
`--largest 10` for more. Invalid libraries/media return exit status 1.

GitHub Pages has an approximately **1 GB published-site limit**, GitHub rejects
files around **100 MB**, and Pages has a **soft 100 GB/month bandwidth limit**.
The checker warns above **800 MB** for the entire local site and fails above
**95 MB per file**, leaving some headroom. It excludes `.git`, virtualenvs,
`node_modules`, Python caches and symlinks from the site-size estimate. It
does not measure traffic or Git history; removing a committed file does not
remove its earlier Git history.

At 192 kbps, **100 songs averaging 3½ minutes use about 504 MB** (about 481 MiB),
before art and other site assets. Long recordings may need external hosting;
this tool deliberately does not lower the requested stream quality.

The scripts do **not** commit, push, deploy or upload anything. Review the
diff and the checker result before your normal publication process. They stage
every output before writing, publish the JSON last, and roll back ordinary
write errors. Do not run simultaneous imports in the same checkout. A killed
process/power failure can leave unreferenced files; inspect the working tree
before retrying. Old audio files are not automatically deleted.
Allow temporary disk space for the batch's prepared streams and any replacement
backups; originals are read in place and never staged or copied.

## Move audio to external storage later

No player code changes are needed. For example, use a **public Supabase Storage
bucket**, or an R2 bucket exposed through a public/custom-domain URL:

1. Upload the existing stream copies, preserving the `audio/` prefix:
   `audio/hey-romeo.mp3`, and so on.
2. Add one top-level field to `library.json`:

   ```json
   "audioBase": "https://PROJECT.supabase.co/storage/v1/object/public/liam-music/"
   ```

   Or use `"audioBase": "https://music.example.com/"` for R2. Keep the final
   slash. The existing `"src": "audio/hey-romeo.mp3"` then resolves to
   `https://music.example.com/audio/hey-romeo.mp3`.
3. Keep covers and lyrics local, or set separate `artBase` / `lyricsBase`
   with the same directory convention.
4. Run the checker. By default it **downloads each referenced remote asset**
   to a temporary directory, checks it fully, then deletes the temporary copy.
   This uses bandwidth. For local preparation, use `--offline`; it checks
   identically laid-out local mirrors but explicitly leaves remote availability
   unverified.
5. Verify playback/seek in the browser, publish the manifest, then remove the
   repository's stream copies only after the external URLs work. Keep your
   private masters separately.

Use public GET URLs, not private S3 API endpoints or expiring signed links.
Configure the storage/CDN to send `Content-Type: audio/mpeg`, support byte
ranges for seeking, and allow your site's origin if CORS is required. No
service-role key or other credential belongs in this public JSON.

With an external base configured, new imports still prepare
`music/audio/<id>.mp3` locally. **Upload these files to the same remote
`audio/` layout before publishing the changed library.** There is no automatic
cloud upload or bucket configuration in these tools. The checker counts remote
media separately from Pages storage; remote-provider quotas still apply.

## Provenance and repeatable checks

The Making History catalogue is derived from the release kit's
`METADATA/Making History - Metadata.csv`. Only track 8, **I'm Just Fucked
Without You**, is marked explicit. All 16 lyric files were compared to the
public `#lyrics` section of `index.html`: after converting HTML paragraphs/
line breaks to plain text, every file matched the kit's `lyrics-clean`
version exactly. **No lyric differences were found.** The original album-version
audio and artwork have since been removed from this demo collection, while all
lyric files remain. They are labelled as album lyrics, never a transcript of a demo.

Run the integration checks with real generated sine-tone audio in disposable
synthetic libraries. Tests copy the tools only, not the current recordings;
changes to the real library's contents do not invalidate the test fixtures:

```bash
python3 tools/test-music-library.py
```

They exercise catalogue batches, read-only dry runs, duplicate rejection,
replacement, all five input formats, tag precedence, new albums, art/lyrics,
playlists, failed-batch rollback, invalid media/schema, size thresholds and
external-base resolution over a temporary loopback HTTP server. MP3 pass-through
checks compare every compressed packet's SHA-256 and order before/after import
for lower-bitrate, 192 kbps and VBR sources, and verify that old tags/art are
gone and our tags are present. Higher-bitrate sources must encode to real
192 kbps CBR frames. Extended catalogue tests cover position aliases, cover
credits, metadata types and unknown years. No test audio is retained in the
repository.

To also prove reproduction of track 2, point `MUSIC_REPRO_SOURCE` at the
privately held original supplied recording:

```bash
MUSIC_REPRO_SOURCE='/private/path/to/original-track-2.mp3' \
  python3 tools/test-music-library.py
```

That optional check only reads the private source, and skips if the reference
recording is no longer in the current release. It compares regenerated metadata
with the release, checks output media and reports whether the MP3 is
byte-identical. Sources eligible for pass-through are instead required to keep
their original compressed packets and parameters, with duration remeasured;
the older re-encoded release need not match byte-for-byte. For encoded sources,
byte identity can also depend on the ffmpeg/libmp3lame version.

Two early versions are not on ReverbNation: Paradise Beach and I Fell Through the Night Like a Stone, supplied by Liam on
10 December 2026 and placed in the early-versions block in album order. Like the other early versions, they show the
album lyrics with the note that the early version may differ.
