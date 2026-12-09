#!/usr/bin/env python3
"""Prepare small streaming copies and update music/library.json; never copy masters."""
from __future__ import annotations

import argparse
from copy import deepcopy
import csv
from datetime import date
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile

sys.dont_write_bytecode = True  # A dry-run must not even create a Python cache.

from music_library import (
    AUDIO_SUFFIXES, DEFAULT_LIBRARY, MAX_FILE_BYTES, TRACK_TEXT_METADATA,
    LibraryError, assert_schema, audio_info, can_copy_mp3, command, json_text,
    load_library, output_location, slugify,
)


def first(*values):
    return next((v for v in values if v is not None and v != ""), None)


def number(value, label="track", *, allow_total=True):
    if value is None or value == "":
        return None
    try:
        result = int(str(value).split("/")[0] if allow_total else str(value))
    except ValueError as exc:
        raise LibraryError(f"Invalid {label}: {value!r}") from exc
    if result < 1:
        raise LibraryError(f"{label} must be positive.")
    return result


def year(value):
    if value is None or value == "":
        return None
    found = re.match(r"^(\d{4})(?:$|[-/])", str(value))
    if not found or int(found[1]) < 1000:
        raise LibraryError(f"Invalid year/date: {value!r}")
    return int(found[1])


def boolean(value, label="explicit"):
    if isinstance(value, bool):
        return value
    token = str(value).strip().lower()
    if token in ("1", "true", "yes", "explicit"):
        return True
    if token in ("0", "2", "false", "no", "clean", "none"):
        return False
    raise LibraryError(f"Invalid {label} value: {value!r} (use true/false).")


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""Examples:
  python3 tools/add-song.py --catalog making-history --track 1 ~/Masters/01.wav
  python3 tools/add-song.py --catalog making-history ~/Masters/
  python3 tools/add-song.py --playlist Favourites --playlist-track what-if-we-win
Metadata priority: flags > catalogue row > audio tags > existing values/defaults.
A whole batch is preflighted and prepared before the library is changed.
MP3 audio at <=192 kbps is stream-copied; other inputs encode at 192 kbps CBR.""")
    parser.add_argument("sources", nargs="*", type=Path, help="Audio files or folders; originals stay in place")
    parser.add_argument("--library", type=Path, default=DEFAULT_LIBRARY)
    parser.add_argument("--catalog", help="Name in music/catalog/ or a CSV path")
    parser.add_argument("--recursive", action="store_true", help="Include audio in subfolders")
    for key, help_text in (
        ("id", "Track id (slugified); single input only"),
        ("title", "Track title; single input only"),
        ("artist", "Track artist"),
        ("album", "Existing album id/title, or title of a new album"),
        ("album-id", "Override the album id"),
        ("album-artist", "Album artist, for compilations"),
        ("edition", "Album edition; an empty string is allowed"),
        ("genre", "Genre, e.g. Singer/Songwriter"),
        ("composer", "Optional composer"),
        ("added", "YYYY-MM-DD; replacements otherwise retain their original added date"),
    ):
        parser.add_argument("--" + key, help=help_text)
    parser.add_argument("--track", type=int, help="Track number/catalogue row; single input only")
    parser.add_argument("--disc", type=int, help="Disc number (default 1)")
    parser.add_argument("--track-count", type=int, help="Full album length, including tracks not yet uploaded")
    parser.add_argument("--year", type=int, help="Release year")
    parser.add_argument("--original-year", type=int, help="Original album release year")
    advisory = parser.add_mutually_exclusive_group()
    advisory.add_argument("--explicit", dest="explicit", action="store_true")
    advisory.add_argument("--clean", dest="explicit", action="store_false")
    parser.set_defaults(explicit=None)
    parser.add_argument("--art", type=Path, help="Cover image; required for a new album")
    parser.add_argument("--lyrics", type=Path, help="UTF-8 lyrics file; single input only")
    parser.add_argument("--playlist", action="append", default=[], help="Playlist title/id to append to; repeatable")
    parser.add_argument("--playlist-track", action="append", default=[], metavar="ID", help="Existing track to append without re-encoding; repeatable")
    parser.add_argument("--replace", action="store_true", help="Allow replacing an existing track/art and explicit album metadata")
    parser.add_argument("--dry-run", action="store_true", help="Read/probe/preflight only; no writes or transcodes")
    return parser.parse_args()


def input_files(args):
    files = []
    for path in args.sources:
        path = path.expanduser().resolve()
        if path.is_dir():
            found = sorted(
                (p for p in (path.rglob("*") if args.recursive else path.iterdir())
                 if p.is_file() and p.suffix.lower() in AUDIO_SUFFIXES),
                key=lambda p: [int(s) if s.isdigit() else s.lower() for s in re.split(r"(\d+)", str(p))],
            )
            if not found:
                raise LibraryError(f"No supported audio files in {path}")
            files.extend(found)
        elif path.is_file() and path.suffix.lower() in AUDIO_SUFFIXES:
            files.append(path)
        else:
            raise LibraryError(f"Not a supported audio file or folder: {path}")
    files = list(dict.fromkeys(p.resolve() for p in files))
    if len(files) > 1 and any(getattr(args, key) is not None for key in ("id", "title", "track", "lyrics")):
        raise LibraryError("--id, --title, --track and --lyrics require a single input file.")
    if not files and (not args.playlist or not args.playlist_track):
        raise LibraryError("Supply audio, or --playlist TITLE with --playlist-track ID.")
    if args.playlist_track and not args.playlist:
        raise LibraryError("--playlist-track needs --playlist.")
    return files


def catalogue(args):
    if not args.catalog:
        return None, []
    path = Path(args.catalog).expanduser()
    if not path.is_file():
        path = args.library.parent / "catalog" / (args.catalog.removesuffix(".csv") + ".csv")
    if not path.is_file():
        raise LibraryError(f"Catalogue not found: {args.catalog}")
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        fields = set(reader.fieldnames or [])
        if not {"title", "slug"}.issubset(fields) or not {"number", "position"}.intersection(fields):
            raise LibraryError("Catalogue needs title, slug and number (or position) columns.")
        rows = list(reader)
    if not rows:
        raise LibraryError(f"Empty catalogue: {path}")
    numbers, ids = set(), set()
    for row in rows:
        if None in row or any(value is None for value in row.values()):
            raise LibraryError(f"Malformed CSV row in {path}")
        row["position"] = number(row.get("position"), "position", allow_total=False)
        row["number"] = number(first(row.get("number"), row["position"]), "catalogue number", allow_total=False)
        if not row["number"] or not row["title"].strip() or not row["slug"].strip():
            raise LibraryError("Catalogue rows need a number, title and slug.")
        if row["number"] in numbers or slugify(row["slug"]) in ids:
            raise LibraryError("Catalogue contains duplicate numbers or slugs.")
        numbers.add(row["number"])
        ids.add(slugify(row["slug"]))
        for key in ("explicit", "cover"):
            if row.get(key):
                row[key] = boolean(row[key], key)
    return path, rows


def select_row(rows, track_number, title):
    if not rows:
        return {}
    candidates = [r for r in rows if r["number"] == track_number] if track_number else [
        r for r in rows if slugify(title) in (slugify(r["title"]), slugify(r["slug"]))
    ]
    if len(candidates) != 1:
        raise LibraryError(f"Cannot match {title!r} to exactly one catalogue row; use numbered filenames/tags or --track.")
    return candidates[0]


def plan_import(args, data, files, catalog_path, rows):
    albums = {a["id"]: a for a in data["albums"]}
    tracks = {t["id"]: t for t in data["tracks"]}
    jobs, art_jobs, lyric_jobs, selected, seen = [], {}, {}, [], set()
    for source in files:
        duration, tags, stream = audio_info(source)
        filename_number = re.match(r"^(\d+)(?:[\s._-]+)", source.stem)
        fallback_title = re.sub(r"^\d+[\s._-]+", "", source.stem).strip()
        input_number = first(args.track, tags.get("track"), tags.get("tracknumber"),
                             filename_number[1] if filename_number else None)
        row = select_row(rows, number(input_number), first(args.title, tags.get("title"), fallback_title))
        title = first(args.title, row.get("title"), tags.get("title"), fallback_title)
        ident = slugify(first(args.id, row.get("slug"), title))
        if ident in seen:
            raise LibraryError(f"Duplicate track id in this batch: {ident}; give distinct titles/ids.")
        seen.add(ident)
        old = tracks.get(ident)
        if old and not args.replace:
            raise LibraryError(f"Track {ident} already exists; use --replace to update it.")
        album_value = first(args.album, row.get("album"), catalog_path.stem if catalog_path else None,
                            tags.get("album"), old.get("album") if old else None)
        if not album_value:
            raise LibraryError(f"{source.name}: supply --album or an album tag/catalogue.")
        album_id = slugify(first(args.album_id, row.get("album_id"), album_value))
        album = albums.get(album_id)
        artist = first(args.artist, row.get("artist"), tags.get("artist"),
                       old.get("artist") if old else None, album.get("artist") if album else None)
        if not artist:
            raise LibraryError(f"{source.name}: supply --artist or an artist tag.")
        genre = first(args.genre, row.get("genre"), tags.get("genre"),
                      old.get("genre") if old else None, album.get("genre") if album else None, "Unknown")
        total_tag = str(first(tags.get("track"), tags.get("tracknumber"), "")).partition("/")[2]
        album_total = number(first(args.track_count, row.get("track_count"), total_tag), "track count")
        release_year = year(first(args.year, row.get("year"), tags.get("date"), tags.get("year")))
        if album is None:
            if not args.art:
                raise LibraryError(f"New album {album_value!r} needs --art path/to/cover.jpg.")
            album = {
                "id": album_id,
                "title": first(args.album, row.get("album_title"), row.get("album"), tags.get("album"), album_value),
                "artist": first(args.album_artist, row.get("album_artist"), tags.get("album_artist"), tags.get("albumartist"), artist),
                "edition": first(args.edition, row.get("edition"), "") or "",
                "year": release_year,
                "originalYear": year(first(args.original_year, row.get("original_year"), tags.get("originaldate"), tags.get("originalyear"), release_year)),
                "genre": genre,
                "art": f"art/{album_id}-600.jpg",
                "artSmall": f"art/{album_id}-300.jpg",
                "trackCount": album_total or 1,
            }
            albums[album_id] = album
        else:
            if args.art and album_id not in {j["album"] for j in jobs} and not args.replace:
                raise LibraryError(f"Updating existing album art needs --replace: {album_id}")
            if args.replace:
                for key, value in (("edition", args.edition), ("year", args.year),
                                   ("originalYear", args.original_year), ("artist", args.album_artist)):
                    if value is not None:
                        album[key] = value
            if album_total is not None:
                album["trackCount"] = max(album["trackCount"], album_total)
        track_number = number(first(args.track, row.get("number"), input_number,
                                    old.get("track") if old else None, 1))
        entry = dict(old or {})
        entry.update({
            "id": ident, "title": title, "artist": artist, "album": album_id,
            "track": track_number,
            "disc": number(first(args.disc, row.get("disc"), tags.get("disc"), tags.get("discnumber"), entry.get("disc"), 1), "disc"),
            "duration": round(duration, 2),
            "src": entry.get("src", f"audio/{ident}.mp3"),
            "genre": genre,
            "explicit": boolean(first(args.explicit, row.get("explicit"), tags.get("explicit"), tags.get("itunesadvisory"), tags.get("rating"), entry.get("explicit"), False)),
            "added": first(args.added, entry.get("added"), date.today().isoformat()),
        })
        for key, value in (("composer", first(args.composer, row.get("composer"), tags.get("composer"))), ("year", release_year)):
            if value is not None:
                entry[key] = value
        if row.get("position") is not None:
            entry["position"] = row["position"]
        for key in TRACK_TEXT_METADATA:
            if row.get(key, "").strip():
                entry[key] = row[key].strip()
        if row.get("cover") is not None and row["cover"] != "":
            entry["cover"] = row["cover"]
        if entry.get("coverOf"):
            entry["cover"] = True
        target = output_location(args.library, entry["src"], data.get("audioBase"))
        if target == source:
            raise LibraryError("Input is already the stream destination. Use the original master outside music/audio/.")
        if target.exists() and not old:
            raise LibraryError(f"Unregistered output file already exists: {target}; review it before importing.")
        lyrics_source = args.lyrics
        if lyrics_source is None and row.get("lyrics"):
            lyrics_source = args.library.parent / row["lyrics"]
        if lyrics_source:
            lyrics_source = lyrics_source.expanduser().resolve()
            if lyrics_source.stat().st_size > MAX_FILE_BYTES:
                raise LibraryError(f"Lyrics exceed 95 MB: {lyrics_source}")
            # Validate before any audio is encoded, including in dry-run.
            lyrics_text = lyrics_source.read_text(encoding="utf-8")
            if not lyrics_text.strip() or "\0" in lyrics_text:
                raise LibraryError(f"Empty/binary lyrics: {lyrics_source}")
            entry["lyrics"] = entry.get("lyrics", f"lyrics/{ident}.txt")
            lyric_target = output_location(args.library, entry["lyrics"], data.get("lyricsBase"))
            if lyric_target.exists() and lyric_target != lyrics_source and not args.replace:
                if lyric_target.read_bytes() != lyrics_source.read_bytes():
                    raise LibraryError(f"Lyrics already exist; use --replace: {lyric_target}")
            lyric_jobs[lyric_target] = lyrics_source
        if args.art:
            for field, size in (("art", 600), ("artSmall", 300)):
                art_target = output_location(args.library, album[field], data.get("artBase"))
                if art_target.exists() and not args.replace:
                    raise LibraryError(f"Artwork already exists; use --replace: {art_target}")
                art_jobs[art_target] = (args.art.expanduser().resolve(), size)
        tracks[ident] = entry
        selected.append(ident)
        jobs.append({"source": source, "target": target, "entry": entry, "album": album_id,
                     "replace": bool(old), "copy_audio": can_copy_mp3(stream)})
    for album_id, album in albums.items():
        album_tracks = [t for t in tracks.values() if t["album"] == album_id]
        album["trackCount"] = max(album["trackCount"], len(album_tracks),
                                  max((t["track"] for t in album_tracks), default=1))
    selected = list(dict.fromkeys(selected + args.playlist_track))
    for ident in selected:
        if ident not in tracks:
            raise LibraryError(f"Unknown playlist track: {ident}")
    playlists = {p["id"]: p for p in data["playlists"]}
    for title in args.playlist:
        ident = slugify(title)
        playlist = playlists.setdefault(ident, {"id": ident, "title": title, "tracks": []})
        playlist["tracks"] = list(dict.fromkeys(playlist["tracks"] + selected))
    data["albums"] = sorted(albums.values(), key=lambda a: a["id"])
    data["tracks"] = sorted(tracks.values(), key=lambda t: (t["album"], t["disc"], t["track"], t["title"].casefold(), t["id"]))
    data["playlists"] = list(playlists.values())
    assert_schema(data)
    if art_jobs:
        try:
            from PIL import Image
        except ImportError as exc:
            raise LibraryError("--art needs Pillow (python3-pil or a virtualenv with Pillow).") from exc
        for source, _ in set(art_jobs.values()):
            with Image.open(source) as cover:
                cover.verify()
    return jobs, art_jobs, lyric_jobs


def write_atomic(path, source):
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=".music-write-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as output, source.open("rb") as incoming:
            shutil.copyfileobj(incoming, output)
        os.chmod(temporary, 0o644)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def commit_files(staged, library_path, original, temporary):
    # Optimistic guard against another import since this one's preflight.
    current = library_path.read_bytes() if library_path.exists() else None
    if current != original:
        raise LibraryError("Library changed during audio preparation; no outputs written. Run this import again.")
    backups, changed = {}, []
    try:
        for index, (target, source) in enumerate(staged.items()):
            if target.exists():
                backup = temporary / f"backup-{index}"
                shutil.copyfile(target, backup)
                backups[target] = backup
            write_atomic(target, source)
            changed.append(target)
    except BaseException:
        for target in reversed(changed):
            if target in backups:
                write_atomic(target, backups[target])
            else:
                target.unlink(missing_ok=True)
        raise


def execute(args):
    args.library = args.library.expanduser().resolve()
    files = input_files(args)
    original = args.library.read_bytes() if args.library.exists() else None
    data = load_library(args.library) if original is not None else {
        "schema": 1, "library": args.artist or "Music", "updated": date.today().isoformat(),
        "albums": [], "tracks": [], "playlists": [],
    }
    assert_schema(data)
    before = deepcopy(data)
    catalog_path, rows = catalogue(args)
    jobs, art_jobs, lyric_jobs = plan_import(args, data, files, catalog_path, rows)
    for job in jobs:
        entry = job["entry"]
        mode = "copy MP3 audio" if job["copy_audio"] else "encode MP3 192 kbps CBR / 44.1 kHz"
        print(f"{'Replace' if job['replace'] else 'Add'} {entry['id']} | {entry['album']} / {entry['disc']}.{entry['track']:02d} | {mode} | {job['target']}")
    for title in args.playlist:
        print(f"Append to playlist: {title}")
    if args.dry_run:
        print(f"Dry run: {len(jobs)} track(s) preflighted; no files written or transcoded.")
        return
    with tempfile.TemporaryDirectory(prefix="music-import-") as directory:
        temporary = Path(directory)
        staged = {}
        albums = {a["id"]: a for a in data["albums"]}
        for index, job in enumerate(jobs):
            entry = job["entry"]
            stream = temporary / f"stream-{index}.mp3"
            album = albums[entry["album"]]
            codec_args = ["-c:a", "copy"] if job["copy_audio"] else [
                "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "44100",
            ]
            command([
                "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
                "-i", job["source"], "-map", "0:a:0", *codec_args,
                "-map_metadata", "-1", "-map_metadata:s:a", "-1", "-map_chapters", "-1",
                "-id3v2_version", "3",
                "-metadata", f"title={entry['title']}", "-metadata", f"artist={entry['artist']}",
                "-metadata", f"album={album['title']}",
                "-metadata", f"track={entry['track']}/{album['trackCount']}", stream,
            ], timeout=1800)
            if stream.stat().st_size > MAX_FILE_BYTES:
                raise LibraryError(f"Stream exceeds 95 MB: {entry['id']} (no outputs written).")
            measured, _, _ = audio_info(stream)
            entry["duration"] = round(measured, 2)
            staged[job["target"]] = stream
        if art_jobs:
            from PIL import Image, ImageOps
            for index, (target, (source, size)) in enumerate(art_jobs.items()):
                image_file = temporary / f"cover-{index}.jpg"
                with Image.open(source) as image:
                    cover = ImageOps.exif_transpose(image).convert("RGB")
                    cover = ImageOps.fit(cover, (size, size), method=Image.Resampling.LANCZOS)
                    cover.save(image_file, "JPEG", quality=88, progressive=True)
                staged[target] = image_file
        for index, (target, source) in enumerate(lyric_jobs.items()):
            copied = temporary / f"lyrics-{index}.txt"
            shutil.copyfile(source, copied)
            if target != source:
                staged[target] = copied
        if data != before:
            data["updated"] = date.today().isoformat()
        assert_schema(data)
        manifest = temporary / "library.json"
        manifest.write_text(json_text(data), encoding="utf-8")
        staged[args.library] = manifest  # Publish references only after every asset is ready.
        commit_files(staged, args.library, original, temporary)
    print(f"Saved {len(jobs)} stream(s); {len(data['tracks'])} tracks in {args.library}.")
    if any(data.get(key, "").startswith(("http://", "https://", "//")) for key in ("audioBase", "artBase", "lyricsBase")):
        print("External base configured: upload the new local mirror files before publishing the library.")
    print("Next: python3 tools/check-library.py" + (f" --library {args.library}" if args.library != DEFAULT_LIBRARY else ""))


if __name__ == "__main__":
    try:
        execute(parse_args())
    except (LibraryError, OSError, UnicodeError, csv.Error, ValueError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)
