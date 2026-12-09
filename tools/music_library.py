"""Shared, dependency-free helpers for the schema-1 music library CLIs."""
from __future__ import annotations

from datetime import date
import json
import math
from pathlib import Path
import re
import subprocess
import unicodedata
from urllib.parse import unquote, urljoin, urlsplit

MAX_FILE_BYTES = 95_000_000
SITE_WARNING_BYTES = 800_000_000
AUDIO_SUFFIXES = {".wav", ".wave", ".flac", ".aif", ".aiff", ".aifc", ".mp3", ".m4a"}
# ffprobe can report nominal 192 kbps MP3 just above 192000 due to frame padding.
MAX_MP3_BIT_RATE = 193_000
MP3_SAMPLE_RATES = {"8000", "11025", "12000", "16000", "22050", "24000", "32000", "44100", "48000"}
TRACK_TEXT_METADATA = ("versionOf", "coverOf", "kind", "lyricsNote", "reverbnationId")
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
DEFAULT_LIBRARY = Path(__file__).resolve().parent.parent / "music" / "library.json"


class LibraryError(Exception):
    pass


def slugify(value):
    value = unicodedata.normalize("NFKD", str(value).replace("&", " and "))
    value = value.encode("ascii", "ignore").decode().lower().replace("'", "")
    result = re.sub(r"[^a-z0-9]+", "-", value).strip("-")
    if not result:
        raise LibraryError("Cannot make an id from this title; supply an ASCII --id.")
    return result


def command(args, timeout=120):
    try:
        result = subprocess.run(
            [str(a) for a in args], capture_output=True, text=True, timeout=timeout
        )
    except FileNotFoundError as exc:
        raise LibraryError(f"{args[0]} is not installed or is not on PATH.") from exc
    except subprocess.TimeoutExpired as exc:
        raise LibraryError(f"{args[0]} timed out after {timeout}s.") from exc
    if result.returncode:
        raise LibraryError(f"{args[0]} failed: {result.stderr.strip()[-2000:]}")
    return result.stdout


def probe(path):
    return json.loads(command([
        "ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", path
    ]))


def audio_info(path):
    info = probe(path)
    streams = [s for s in info.get("streams", []) if s.get("codec_type") == "audio"]
    if not streams:
        raise LibraryError(f"No audio stream: {path}")
    stream = streams[0]
    raw = info.get("format", {}).get("duration") or stream.get("duration")
    try:
        duration = float(raw)
    except (TypeError, ValueError) as exc:
        raise LibraryError(f"Cannot measure duration: {path}") from exc
    if not math.isfinite(duration) or duration <= 0:
        raise LibraryError(f"Invalid duration: {path}")
    tags = {}
    for container in (info.get("format", {}), stream):
        tags.update({str(k).lower(): str(v) for k, v in container.get("tags", {}).items()})
    return duration, tags, stream


def can_copy_mp3(stream):
    """Keep already-compressed MP3 frames at/below our streaming bitrate cap.

    Use the audio stream bitrate, not a container rate inflated by ID3/artwork.
    Unknown bitrates take the encoding path instead of guessing at their size.
    """
    try:
        bitrate = int(stream.get("bit_rate", 0))
    except (TypeError, ValueError):
        return False
    return stream.get("codec_name") == "mp3" and 0 < bitrate <= MAX_MP3_BIT_RATE


def load_library(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise LibraryError(f"Cannot read {path}: {exc}") from exc


def valid_date(value):
    try:
        return isinstance(value, str) and len(value) == 10 and date.fromisoformat(value) is not None
    except ValueError:
        return False


def positive_int(value):
    return type(value) is int and value > 0


def schema_errors(data):
    """Return all structural problems without trusting shapes from the JSON."""
    errors = []
    if not isinstance(data, dict):
        return ["Library must be a JSON object."]
    if type(data.get("schema")) is not int or data["schema"] != 1:
        errors.append("schema must be 1.")
    if not isinstance(data.get("library"), str) or not data["library"].strip():
        errors.append("library must be a non-empty name.")
    if not valid_date(data.get("updated")):
        errors.append("updated must be an ISO date (YYYY-MM-DD).")
    for field in ("audioBase", "artBase", "lyricsBase"):
        if field in data:
            base = data[field]
            if not isinstance(base, str) or not base.endswith("/") or urlsplit(base).scheme not in ("", "http", "https"):
                errors.append(f"{field} must be a relative or HTTP(S) directory URL ending in /.")
    groups = {}
    for kind in ("albums", "tracks", "playlists"):
        values = data.get(kind)
        groups[kind] = {}
        if not isinstance(values, list):
            errors.append(f"{kind} must be an array.")
            continue
        for i, value in enumerate(values):
            label = f"{kind}[{i}]"
            if not isinstance(value, dict):
                errors.append(f"{label} must be an object.")
                continue
            ident = value.get("id")
            if not isinstance(ident, str) or not SLUG.fullmatch(ident):
                errors.append(f"{label}.id must be a lowercase, hyphenated slug.")
            elif ident in groups[kind]:
                errors.append(f"Duplicate {kind} id: {ident}.")
            else:
                groups[kind][ident] = value
            fields = {
                "albums": ("title", "artist", "genre", "art", "artSmall"),
                "tracks": ("title", "artist", "album", "genre", "src"),
                "playlists": ("title",),
            }[kind]
            for field in fields:
                if not isinstance(value.get(field), str) or not value[field].strip():
                    errors.append(f"{label}.{field} must be a non-empty string.")
            if kind == "albums":
                if not isinstance(value.get("edition"), str):
                    errors.append(f"{label}.edition must be a string (empty is allowed).")
                for field in ("year", "originalYear"):
                    year = value.get(field)
                    if field not in value or (year is not None and (type(year) is not int or not 1000 <= year <= 9999)):
                        errors.append(f"{label}.{field} must be a four-digit year or null.")
                if not positive_int(value.get("trackCount")):
                    errors.append(f"{label}.trackCount must be a positive integer.")
            elif kind == "tracks":
                for field in ("track", "disc"):
                    if not positive_int(value.get(field)):
                        errors.append(f"{label}.{field} must be a positive integer.")
                duration = value.get("duration")
                if type(duration) not in (int, float) or not math.isfinite(duration) or duration <= 0 or abs(duration - round(duration, 2)) > 1e-8:
                    errors.append(f"{label}.duration must be positive seconds with at most two decimal places.")
                if type(value.get("explicit")) is not bool:
                    errors.append(f"{label}.explicit must be true or false.")
                if not valid_date(value.get("added")):
                    errors.append(f"{label}.added must be an ISO date.")
                for field in ("lyrics", "composer", *TRACK_TEXT_METADATA):
                    if field in value and (not isinstance(value[field], str) or not value[field].strip()):
                        errors.append(f"{label}.{field} must be a non-empty string when present.")
                if "position" in value and not positive_int(value["position"]):
                    errors.append(f"{label}.position must be a positive integer when present.")
                if "cover" in value and type(value["cover"]) is not bool:
                    errors.append(f"{label}.cover must be true or false when present.")
                if "coverOf" in value and value.get("cover") is not True:
                    errors.append(f"{label}.coverOf requires cover: true.")
                if "year" in value and (type(value["year"]) is not int or not 1000 <= value["year"] <= 9999):
                    errors.append(f"{label}.year must be a four-digit integer when present.")
            else:
                tracks = value.get("tracks")
                if not isinstance(tracks, list) or any(not isinstance(t, str) for t in tracks):
                    errors.append(f"{label}.tracks must be an array of track ids.")
                elif len(set(tracks)) != len(tracks):
                    errors.append(f"{label}.tracks contains duplicate ids.")
    counts = {}
    slots = set()
    sources = set()
    for ident, track in groups["tracks"].items():
        source = track.get("src")
        if isinstance(source, str):
            if source in sources:
                errors.append(f"Duplicate stream reference: {source}.")
            sources.add(source)
        album = track.get("album")
        if not isinstance(album, str) or album not in groups["albums"]:
            errors.append(f"Track {ident}: unknown album {album!r}.")
            continue
        counts[album] = counts.get(album, 0) + 1
        if positive_int(track.get("disc")) and positive_int(track.get("track")):
            slot = (album, track["disc"], track["track"])
            if slot in slots:
                errors.append(f"Duplicate album/disc/track slot: {slot}.")
            slots.add(slot)
    for ident, album in groups["albums"].items():
        if positive_int(album.get("trackCount")) and album["trackCount"] < counts.get(ident, 0):
            errors.append(f"Album {ident}: trackCount is less than its registered track count.")
        if positive_int(album.get("trackCount")):
            for track in groups["tracks"].values():
                if track.get("album") == ident and positive_int(track.get("track")) and track["track"] > album["trackCount"]:
                    errors.append(f"Album {ident}: trackCount is less than track number {track['track']}.")
    for ident, playlist in groups["playlists"].items():
        if isinstance(playlist.get("tracks"), list):
            for track in playlist["tracks"]:
                if isinstance(track, str) and track not in groups["tracks"]:
                    errors.append(f"Playlist {ident}: unknown track {track!r}.")
    return errors


def asset_location(library_path, reference, base=None):
    """Match new URL(reference, new URL(base, libraryURL)) used by the player."""
    library_path = library_path.resolve()
    if not isinstance(reference, str) or not reference.strip():
        raise LibraryError("Asset reference must be a non-empty URL.")
    url = urljoin(urljoin(library_path.as_uri(), base or ""), reference)
    parts = urlsplit(url)
    if parts.scheme in ("http", "https") and parts.netloc:
        return url
    if parts.scheme != "file" or parts.netloc:
        raise LibraryError(f"Unsupported asset URL: {reference}")
    path = Path(unquote(parts.path)).resolve()
    site = library_path.parent.parent
    if not path.is_relative_to(site):
        raise LibraryError(f"Local asset escapes the site directory: {reference}")
    return path


def output_location(library_path, reference, base=None):
    """Remote bases use an identically laid-out local staging mirror."""
    if urlsplit(reference).scheme or reference.startswith("//"):
        raise LibraryError(f"Cannot write an absolute asset URL: {reference}")
    if base and (urlsplit(base).scheme or base.startswith("//")):
        base = None
    result = asset_location(library_path, reference, base)
    if not isinstance(result, Path):
        raise LibraryError(f"Cannot write to remote asset: {reference}")
    return result


def assert_schema(data):
    errors = schema_errors(data)
    if errors:
        raise LibraryError("Invalid library:\n- " + "\n- ".join(errors))


def json_text(data):
    return json.dumps(data, ensure_ascii=False, indent=2) + "\n"
