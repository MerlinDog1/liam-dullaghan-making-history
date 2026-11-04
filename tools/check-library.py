#!/usr/bin/env python3
"""Validate schema, media, references and GitHub Pages size headroom."""
from __future__ import annotations

import argparse
from pathlib import Path
import sys
import tempfile
from urllib.error import URLError
from urllib.request import Request, urlopen

sys.dont_write_bytecode = True

from music_library import (
    DEFAULT_LIBRARY, MAX_FILE_BYTES, MP3_SAMPLE_RATES, SITE_WARNING_BYTES, LibraryError,
    asset_location, audio_info, can_copy_mp3, load_library, output_location, probe, schema_errors,
)

SKIP_DIRECTORIES = {".git", ".venv", "venv", "node_modules", "__pycache__", ".pytest_cache"}


def mb(size):
    return f"{size / 1_000_000:.2f} MB"


def download(url, destination):
    request = Request(url, headers={"User-Agent": "music-library-check/1"})
    with urlopen(request, timeout=30) as response, destination.open("wb") as output:
        length = response.headers.get("Content-Length")
        if length and int(length) > MAX_FILE_BYTES:
            raise LibraryError(f"Remote file exceeds 95 MB: {url}")
        size = 0
        while chunk := response.read(128 * 1024):
            size += len(chunk)
            if size > MAX_FILE_BYTES:
                raise LibraryError(f"Remote file exceeds 95 MB: {url}")
            output.write(chunk)
    return destination


def site_files(root):
    # Include all published-looking files, not only referenced music.
    for entry in root.iterdir():
        if entry.name in SKIP_DIRECTORIES or entry.is_symlink():
            continue
        if entry.is_dir():
            yield from site_files(entry)
        elif entry.is_file():
            yield entry


def check(args):
    library = args.library.expanduser().resolve()
    data = load_library(library)
    errors = schema_errors(data)
    warnings = []
    if errors:
        for error in errors:
            print(f"ERROR: {error}")
        print(f"FAIL: {len(errors)} schema error(s); media checks not run.")
        return 1
    assets, external, referenced = {}, {}, set()
    with tempfile.TemporaryDirectory(prefix="music-check-") as directory:
        temporary = Path(directory)

        def locate(reference, base_key):
            base = data.get(base_key)
            location = asset_location(library, reference, base)
            key = str(location)
            if key in assets:
                return assets[key]
            if isinstance(location, str):
                if args.offline:
                    location = output_location(library, reference, base)
                    warnings.append(f"Remote asset NOT verified; checking local mirror: {key}")
                else:
                    destination = temporary / f"remote-{len(assets)}"
                    location = download(location, destination)
                    external[key] = location.stat().st_size
            if not location.is_file():
                raise LibraryError(f"Missing file: {location}")
            if location.stat().st_size > MAX_FILE_BYTES:
                raise LibraryError(f"File exceeds 95 MB: {location}")
            assets[key] = location
            referenced.add(location.resolve())
            return location

        for track in data["tracks"]:
            try:
                path = locate(track["src"], "audioBase")
                measured, _, stream = audio_info(path)
                if abs(measured - track["duration"]) > 0.5:
                    errors.append(f"{track['id']}: duration {track['duration']:.2f}s differs from ffprobe {measured:.2f}s.")
                if not can_copy_mp3(stream) or stream.get("sample_rate") not in MP3_SAMPLE_RATES:
                    errors.append(f"{track['id']}: expected MP3 at <=192 kbps (193 kbps tolerance), with a valid MP3 sample rate.")
            except (LibraryError, OSError, ValueError, URLError) as exc:
                errors.append(f"{track['id']}: {exc}")
            if "lyrics" in track:
                try:
                    text = locate(track["lyrics"], "lyricsBase").read_text(encoding="utf-8")
                    if not text.strip() or "\0" in text:
                        errors.append(f"{track['id']}: lyrics are empty or contain binary NUL characters.")
                except (LibraryError, OSError, UnicodeError, ValueError, URLError) as exc:
                    errors.append(f"{track['id']} lyrics: {exc}")
        for album in data["albums"]:
            for field, expected in (("art", 600), ("artSmall", 300)):
                try:
                    path = locate(album[field], "artBase")
                    with path.open("rb") as handle:
                        if handle.read(2) != b"\xff\xd8":
                            raise LibraryError("Cover must be JPEG.")
                    info = probe(path)
                    stream = next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), {})
                    if (stream.get("width"), stream.get("height")) != (expected, expected):
                        errors.append(f"{album['id']} {field}: expected {expected} × {expected} pixels.")
                except (LibraryError, OSError, ValueError, URLError) as exc:
                    errors.append(f"{album['id']} {field}: {exc}")

        # Catalogue lyrics are deliberately present before their audio. Validate
        # those UTF-8 files as well, without claiming they are playable tracks.
        lyric_dir = library.parent / "lyrics"
        if lyric_dir.is_dir():
            for path in lyric_dir.glob("*.txt"):
                if path.resolve() not in referenced:
                    try:
                        text = path.read_text(encoding="utf-8")
                        if not text.strip() or "\0" in text:
                            errors.append(f"{path.name}: empty/binary lyrics.")
                    except (OSError, UnicodeError) as exc:
                        errors.append(f"{path.name}: lyrics are not readable UTF-8: {exc}")

        root = (args.site_root or library.parent.parent).expanduser().resolve()
        sizes = [(path.stat().st_size, path.relative_to(root).as_posix()) for path in site_files(root)]
        total = sum(size for size, _ in sizes)
        if total > SITE_WARNING_BYTES:
            warnings.append(f"Site is above 800 MB: {mb(total)}; plan external audio hosting before approaching 1 GB.")
        for size, name in sizes:
            if size > MAX_FILE_BYTES:
                errors.append(f"{name}: {mb(size)} exceeds the conservative 95 MB per-file limit.")
        library_size = sum(path.stat().st_size for path in set(assets.values()))
        print(f"Library: {len(data['tracks'])} track(s), {len(data['albums'])} album(s), {len(data['playlists'])} playlist(s).")
        print(f"Referenced media: {mb(library_size)}; local site: {mb(total)} ({len(sizes)} files).")
        if external:
            print(f"Externally hosted media: {mb(sum(external.values()))} (downloaded and verified; not counted towards Pages size).")
        print("Largest local site files:")
        for size, name in sorted(sizes, reverse=True)[:args.largest]:
            print(f"  {mb(size):>12}  {name}")
        if external:
            print("Largest external files:")
            for url, size in sorted(external.items(), key=lambda item: item[1], reverse=True)[:args.largest]:
                print(f"  {mb(size):>12}  {url}")
    for warning in warnings:
        print(f"WARNING: {warning}")
    for error in errors:
        print(f"ERROR: {error}")
    print(f"{'FAIL' if errors else 'PASS'}: {len(errors)} error(s), {len(warnings)} warning(s)." +
          (" Offline mode: remote availability remains unverified." if args.offline else ""))
    return 1 if errors else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--library", type=Path, default=DEFAULT_LIBRARY)
    parser.add_argument("--site-root", type=Path, help="Directory to size (default: parent of music/)")
    parser.add_argument("--largest", type=int, default=5, help="How many largest files to show")
    parser.add_argument("--offline", action="store_true", help="Check local mirrors instead of downloading external assets; warns that remote files are unverified")
    try:
        arguments = parser.parse_args()
        if arguments.largest < 1:
            parser.error("--largest must be positive.")
        sys.exit(check(arguments))
    except (LibraryError, OSError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
