#!/usr/bin/env python3
"""Real ffmpeg/ffprobe CLI integration tests using disposable synthetic libraries."""
from __future__ import annotations

from contextlib import contextmanager
import csv
from functools import partial
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from threading import Thread
import unittest

sys.dont_write_bytecode = True

from music_library import TRACK_TEXT_METADATA, can_copy_mp3, schema_errors

ROOT = Path(__file__).resolve().parent.parent


def run(*args, success=True):
    result = subprocess.run(
        [str(a) for a in args], capture_output=True, text=True, timeout=180,
    )
    if success and result.returncode:
        raise AssertionError(result.stdout + result.stderr)
    if not success and not result.returncode:
        raise AssertionError("Expected a failure: " + result.stdout)
    return result


def snapshot(root):
    return {p.relative_to(root).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob("*") if p.is_file()}


def probe(path):
    return json.loads(run("ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", path).stdout)


def audio_packets(path):
    """Hash compressed packet payloads, not decoded PCM or changing ID3 headers."""
    data = json.loads(run(
        "ffprobe", "-v", "error", "-select_streams", "a:0", "-show_packets",
        "-show_data_hash", "sha256", "-show_entries", "packet=size,data_hash",
        "-of", "json", path,
    ).stdout)
    return [(int(packet["size"]), packet["data_hash"]) for packet in data["packets"]]


class MP3Policy(unittest.TestCase):
    def test_copy_bitrate_boundary_and_unknown_rate(self):
        for bitrate, expected in (("128000", True), ("192000", True), ("192999", True),
                                  ("193000", True), ("193001", False), ("320000", False),
                                  ("0", False), ("-1", False), ("N/A", False), (None, False)):
            with self.subTest(bitrate=bitrate):
                self.assertEqual(can_copy_mp3({"codec_name": "mp3", "bit_rate": bitrate}), expected)
        self.assertFalse(can_copy_mp3({"codec_name": "mp3"}))
        for codec in ("aac", "flac", "pcm_s16le"):
            self.assertFalse(can_copy_mp3({"codec_name": codec, "bit_rate": "128000"}))


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


@contextmanager
def http_site(root):
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(root)))
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/music/"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


class MusicCLI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from PIL import Image
        cls.scratch = tempfile.TemporaryDirectory(prefix="music-cli-tests-")
        cls.source_dir = Path(cls.scratch.name)
        cls.tone = cls.source_dir / "source.wav"
        run("ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
            "sine=frequency=440:sample_rate=48000:duration=1.25", "-ac", "2", cls.tone)
        # Keep regression fixtures independent of the real library's changing
        # recordings, artwork and size. No owner audio is copied by this suite.
        cls.fixture = cls.source_dir / "fixture"
        shutil.copytree(ROOT / "tools", cls.fixture / "tools", ignore=shutil.ignore_patterns("__pycache__"))
        music = cls.fixture / "music"
        for directory in ("audio", "art", "catalog", "lyrics"):
            (music / directory).mkdir(parents=True)
        for size in (600, 300):
            Image.new("RGB", (size, size), (50, 70, 90)).save(
                music / f"art/making-history-{size}.jpg", quality=88, progressive=True,
            )
        with (music / "catalog/making-history.csv").open("w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(["number", "title", "slug", "explicit", "genre", "lyrics"])
            for number, title, ident in ((1, "Radio Verona", "radio-verona"),
                                         (2, "What If We Win", "what-if-we-win"),
                                         (3, "Choirs of Angels Sang", "choirs-of-angels-sang")):
                writer.writerow([number, title, ident, "false", "Singer/Songwriter", f"lyrics/{ident}.txt"])
                (music / f"lyrics/{ident}.txt").write_text(f"Synthetic test lyrics for {title}.\n", encoding="utf-8")
        baseline_audio = music / "audio/what-if-we-win.mp3"
        run("ffmpeg", "-nostdin", "-v", "error", "-i", cls.tone, "-c:a", "libmp3lame",
            "-b:a", "192k", "-ar", "44100", baseline_audio)
        baseline = {
            "schema": 1, "library": "Test Music", "updated": "2026-01-01",
            "albums": [{"id": "making-history", "title": "Making History", "artist": "Liam Dullaghan",
                        "edition": "Test edition", "year": 2026, "originalYear": 2011,
                        "genre": "Singer/Songwriter", "art": "art/making-history-600.jpg",
                        "artSmall": "art/making-history-300.jpg", "trackCount": 16}],
            "tracks": [{"id": "what-if-we-win", "title": "What If We Win", "artist": "Liam Dullaghan",
                        "album": "making-history", "track": 2, "disc": 1,
                        "duration": round(float(probe(baseline_audio)["format"]["duration"]), 2),
                        "src": "audio/what-if-we-win.mp3", "lyrics": "lyrics/what-if-we-win.txt",
                        "genre": "Singer/Songwriter", "explicit": False, "added": "2026-01-01"}],
            "playlists": [],
        }
        (music / "library.json").write_text(json.dumps(baseline), encoding="utf-8")

    @classmethod
    def tearDownClass(cls):
        cls.scratch.cleanup()

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="music-test-site-")
        self.root = Path(self.temporary.name) / "site"
        shutil.copytree(self.fixture, self.root)
        self.library = self.root / "music/library.json"

    def tearDown(self):
        self.temporary.cleanup()

    def cli(self, *args, success=True):
        return run(sys.executable, self.root / "tools/add-song.py", "--library", self.library, *args, success=success)

    def check(self, *args, success=True):
        return run(sys.executable, self.root / "tools/check-library.py", "--library", self.library, *args, success=success)

    def read(self):
        return json.loads(self.library.read_text())

    def save(self, data):
        self.library.write_text(json.dumps(data))

    def catalog(self, fields, rows):
        path = Path(self.temporary.name) / "test-catalog.csv"
        with path.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=fields)
            writer.writeheader()
            writer.writerows(rows)
        return path

    def test_catalogue_batch_dry_run_duplicate_and_playlist(self):
        incoming = Path(self.temporary.name) / "masters"
        incoming.mkdir()
        shutil.copyfile(self.tone, incoming / "03 Choirs.wav")
        shutil.copyfile(self.tone, incoming / "01 Radio.wav")
        before = snapshot(self.root)
        self.cli("--catalog", "making-history", "--playlist", "Album picks", "--dry-run", incoming)
        self.assertEqual(snapshot(self.root), before, "dry-run must not write anything")
        self.cli("--catalog", "making-history", "--playlist", "Album picks", incoming)
        data = self.read()
        self.assertEqual([t["track"] for t in data["tracks"]], [1, 2, 3])
        self.assertEqual(data["playlists"][0]["tracks"], ["radio-verona", "choirs-of-angels-sang"])
        self.assertEqual(data["tracks"][1], json.loads((self.fixture / "music/library.json").read_text())["tracks"][0])
        self.assertEqual((self.root / "music/audio/what-if-we-win.mp3").read_bytes(),
                         (self.fixture / "music/audio/what-if-we-win.mp3").read_bytes())
        self.assertFalse(list(self.root.rglob("*.wav")), "masters must never be copied into site")
        stream = probe(self.root / "music/audio/radio-verona.mp3")["streams"][0]
        self.assertEqual((stream["codec_name"], stream["sample_rate"], stream["bit_rate"]), ("mp3", "44100", "192000"))
        before = snapshot(self.root)
        self.cli("--catalog", "making-history", incoming, success=False)
        self.assertEqual(snapshot(self.root), before, "duplicate refusal must not write")
        self.cli("--catalog", "making-history", "--replace", incoming)
        self.cli("--playlist", "Album picks", "--playlist-track", "what-if-we-win", "--playlist-track", "radio-verona")
        self.assertEqual(self.read()["playlists"][0]["tracks"], ["radio-verona", "choirs-of-angels-sang", "what-if-we-win"])
        self.assertIn("PASS:", self.check().stdout)

    def test_tagged_new_album_and_artwork(self):
        from PIL import Image
        source = Path(self.temporary.name) / "tagged.flac"
        art = Path(self.temporary.name) / "cover.png"
        lyrics = Path(self.temporary.name) / "words.txt"
        Image.new("RGB", (900, 700), (40, 60, 80)).save(art)
        lyrics.write_text("A line with a café and a moon\n", encoding="utf-8")
        run("ffmpeg", "-nostdin", "-v", "error", "-i", self.tone,
            "-metadata", "title=A Tagged Tone", "-metadata", "artist=Liam Dullaghan",
            "-metadata", "album=Another Album", "-metadata", "track=3/12",
            "-metadata", "date=2025", "-metadata", "composer=Test Composer",
            "-metadata", "genre=Folk", source)
        self.cli("--art", art, "--lyrics", lyrics, "--genre", "Acoustic", "--explicit", source)
        data = self.read()
        track = next(t for t in data["tracks"] if t["id"] == "a-tagged-tone")
        album = next(a for a in data["albums"] if a["id"] == "another-album")
        self.assertEqual((track["track"], track["genre"], track["year"], track["composer"], track["explicit"]),
                         (3, "Acoustic", 2025, "Test Composer", True))
        self.assertEqual((album["trackCount"], album["year"]), (12, 2025))
        for field, size in (("art", 600), ("artSmall", 300)):
            with Image.open(self.root / "music" / album[field]) as image:
                self.assertEqual(image.size, (size, size))
                self.assertEqual(image.format, "JPEG")
                self.assertTrue(image.info.get("progressive") or image.info.get("progression"))
        self.assertEqual((self.root / "music" / track["lyrics"]).read_bytes(), lyrics.read_bytes())
        self.assertIn("PASS:", self.check().stdout)

    def test_all_supported_input_formats(self):
        for index, extension in enumerate(("wav", "flac", "aiff", "mp3", "m4a"), start=17):
            source = Path(self.temporary.name) / ("input." + extension)
            run("ffmpeg", "-nostdin", "-v", "error", "-i", self.tone, source)
            self.cli("--album", "making-history", "--title", "Tone " + extension,
                     "--track", str(index), source)
            if extension != "mp3":
                stream = probe(self.root / f"music/audio/tone-{extension}.mp3")["streams"][0]
                self.assertEqual((stream["codec_name"], stream["sample_rate"], stream["bit_rate"]),
                                 ("mp3", "44100", "192000"))
        self.assertEqual(len(self.read()["tracks"]), 6)
        self.assertEqual(self.read()["albums"][0]["trackCount"], 21)
        self.assertIn("PASS:", self.check().stdout)

    def test_mp3_copy_preserves_compressed_frames_and_replaces_tags_and_art(self):
        cases = (("128k", "48000"), ("192k", "44100"), ("192k", "48000"),
                 ("64k", "22050"), ("vbr", "44100"))
        for track_number, (bitrate, rate) in enumerate(cases, start=17):
            with self.subTest(bitrate=bitrate, rate=rate):
                ident = f"copied-{bitrate}-{rate}"
                source = Path(self.temporary.name) / f"{ident}.mp3"
                codec_args = ("-q:a", "7") if bitrate == "vbr" else ("-b:a", bitrate)
                run("ffmpeg", "-nostdin", "-v", "error", "-i", self.tone,
                    "-i", self.fixture / "music/art/making-history-300.jpg", "-map", "0:a", "-map", "1:v",
                    "-c:a", "libmp3lame", *codec_args, "-ar", rate,
                    "-c:v", "copy", "-disposition:v", "attached_pic",
                    "-metadata", "title=Old title", "-metadata", "artist=Old artist",
                    "-metadata", "album=Old album", "-metadata", "track=99/99",
                    "-metadata", "comment=Old comment", "-metadata", "copyright=Old copyright",
                    "-metadata", "source_url=https://example.invalid/old", source)
                before_source = hashlib.sha256(source.read_bytes()).hexdigest()
                original = probe(source)
                self.assertTrue(any(s.get("disposition", {}).get("attached_pic") for s in original["streams"]))
                original_audio = next(s for s in original["streams"] if s["codec_type"] == "audio")
                self.assertTrue(can_copy_mp3(original_audio))
                title = f"Copied {bitrate} {rate}"
                args = ("--album", "making-history", "--artist", "Liam Dullaghan",
                        "--title", title, "--track", str(track_number),
                        "--track-count", str(track_number), source)
                before_site = snapshot(self.root)
                self.assertIn("copy MP3 audio", self.cli(*args, "--dry-run").stdout)
                self.assertEqual(snapshot(self.root), before_site)
                self.assertIn("copy MP3 audio", self.cli(*args).stdout)
                destination = self.root / f"music/audio/{ident}.mp3"
                copied = probe(destination)
                self.assertEqual(len(copied["streams"]), 1, "old embedded art must be stripped")
                for field in ("codec_name", "sample_rate", "channels", "bit_rate"):
                    self.assertEqual(copied["streams"][0][field], original_audio[field])
                original_packets = audio_packets(source)
                self.assertGreater(len(original_packets), 30)
                self.assertEqual(audio_packets(destination), original_packets,
                                 "every compressed frame must survive unchanged and in order")
                expected_tags = {"title": title, "artist": "Liam Dullaghan", "album": "Making History",
                                 "track": f"{track_number}/{track_number}"}
                tags = copied["format"]["tags"]
                self.assertEqual({k: v for k, v in tags.items() if k != "encoder"}, expected_tags)
                self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), before_source)
                entry = next(t for t in self.read()["tracks"] if t["id"] == ident)
                self.assertEqual(entry["duration"], round(float(copied["format"]["duration"]), 2))
        self.assertIn("PASS:", self.check().stdout)

    def test_high_bitrate_mp3_encodes_at_192k_cbr_and_checker_rejects_original(self):
        for track_number, bitrate in enumerate(("256k", "320k"), start=17):
            with self.subTest(bitrate=bitrate):
                source = Path(self.temporary.name) / f"high-{bitrate}.mp3"
                run("ffmpeg", "-nostdin", "-v", "error", "-i", self.tone,
                    "-c:a", "libmp3lame", "-b:a", bitrate, source)
                title = f"High {bitrate}"
                self.assertIn("encode MP3 192 kbps CBR", self.cli(
                    "--album", "making-history", "--title", title, "--track", str(track_number), source,
                ).stdout)
                destination = self.root / f"music/audio/high-{bitrate}.mp3"
                stream = probe(destination)["streams"][0]
                self.assertEqual((stream["codec_name"], stream["sample_rate"], stream["bit_rate"]),
                                 ("mp3", "44100", "192000"))
                packets = audio_packets(destination)
                self.assertNotEqual(packets, audio_packets(source))
                self.assertTrue({size for size, _ in packets} <= {626, 627}, "192k CBR frame lengths")
        self.assertIn("PASS:", self.check().stdout)
        shutil.copyfile(source, destination)
        self.assertIn("expected MP3 at <=192 kbps", self.check(success=False).stdout)

    def test_catalogue_position_alias_and_demo_metadata_without_years(self):
        incoming = Path(self.temporary.name) / "demos"
        incoming.mkdir()
        for index in (1, 2):
            run("ffmpeg", "-nostdin", "-v", "error", "-i", self.tone,
                "-c:a", "libmp3lame", "-b:a", "128k", "-metadata", "album=Stale album",
                "-metadata", "artist=Stale artist", incoming / f"{index:02} Demo.mp3")
        fields = ["position", "album", "artist", "title", "slug", "kind", "versionOf", "coverOf",
                  "cover", "lyrics", "lyricsNote", "reverbnationId"]
        common = {"album": "Demos & Outtakes", "artist": "Liam Dullaghan"}
        path = self.catalog(fields, [
            {**common, "position": "1", "title": "Early Radio", "slug": "early-radio", "kind": "demo",
             "versionOf": "radio-verona", "lyrics": "lyrics/radio-verona.txt",
             "lyricsNote": "Early demo; some words differ.", "reverbnationId": "0012345"},
            {**common, "position": "2", "title": "A Cover", "slug": "a-cover", "kind": "cover",
             "coverOf": "Original Artist — Original Song", "cover": "false",
             "lyricsNote": "Lyrics unavailable.", "reverbnationId": "23456"},
        ])
        args = ("--catalog", path, "--art", self.fixture / "music/art/making-history-600.jpg", incoming)
        before = snapshot(self.root)
        self.cli(*args, "--dry-run")
        self.assertEqual(snapshot(self.root), before)
        self.cli(*args)
        data = self.read()
        album = next(a for a in data["albums"] if a["id"] == "demos-and-outtakes")
        self.assertEqual(album["title"], "Demos & Outtakes", "catalogue album must win over old tags")
        self.assertIsNone(album["year"])
        self.assertIsNone(album["originalYear"])
        tracks = [t for t in data["tracks"] if t["album"] == album["id"]]
        self.assertEqual([t["track"] for t in tracks], [1, 2])
        self.assertEqual([t["position"] for t in tracks], [1, 2])
        self.assertTrue(all(type(t["position"]) is int for t in tracks))
        self.assertTrue(all("year" not in t and t["artist"] == common["artist"] for t in tracks))
        self.assertEqual((tracks[0]["versionOf"], tracks[0]["kind"], tracks[0]["reverbnationId"]),
                         ("radio-verona", "demo", "0012345"))
        self.assertEqual(tracks[0]["lyricsNote"], "Early demo; some words differ.")
        self.assertIn("lyrics", tracks[0])
        self.assertEqual(tracks[1]["coverOf"], "Original Artist — Original Song")
        self.assertIs(tracks[1]["cover"], True)
        self.assertNotIn("lyrics", tracks[1])
        self.assertIn("PASS:", self.check().stdout)
        self.cli("--catalog", path, "--replace", incoming)
        self.assertEqual(self.read(), data, "replacement must retain optional metadata and added dates")

    def test_catalogue_number_and_position_are_independent(self):
        path = self.catalog(["number", "position", "title", "slug"], [
            {"number": "17", "position": "1", "title": "Numbered Demo", "slug": "numbered-demo"},
        ])
        self.cli("--catalog", path, "--album", "making-history", "--track", "17", self.tone)
        entry = next(t for t in self.read()["tracks"] if t["id"] == "numbered-demo")
        self.assertEqual((entry["track"], entry["position"]), (17, 1))

    def test_catalogue_rejects_invalid_positions_without_writes(self):
        for position in ("0", "1.5", "1/2", "unknown"):
            with self.subTest(position=position):
                path = self.catalog(["position", "title", "slug"], [
                    {"position": position, "title": "Invalid Demo", "slug": "invalid-demo"},
                ])
                before = snapshot(self.root)
                result = self.cli("--catalog", path, "--album", "making-history", self.tone, success=False)
                self.assertIn("position", result.stderr)
                self.assertEqual(snapshot(self.root), before)

    def test_optional_metadata_schema_types(self):
        invalid_fields = [("position", value) for value in (0, 1.5, "1", True)] + [
            ("cover", "true"), ("coverOf", "Original artist"),
        ] + [(field, 123) for field in TRACK_TEXT_METADATA]
        for field, value in invalid_fields:
            with self.subTest(field=field, value=value):
                data = self.read()
                data["tracks"][0][field] = value
                self.assertTrue(any(field in message for message in schema_errors(data)))

    def test_failed_batch_is_unchanged(self):
        incoming = Path(self.temporary.name) / "masters"
        incoming.mkdir()
        shutil.copyfile(self.tone, incoming / "01.wav")
        (incoming / "03.wav").write_text("not audio")
        before = snapshot(self.root)
        self.cli("--catalog", "making-history", incoming, success=False)
        self.assertEqual(snapshot(self.root), before)

    @unittest.skipIf(os.geteuid() == 0, "root ignores read-only directory permissions")
    def test_write_failure_rolls_back_stream(self):
        from PIL import Image
        art = Path(self.temporary.name) / "cover.png"
        Image.new("RGB", (600, 600), (80, 40, 60)).save(art)
        before = snapshot(self.root)
        destination = self.root / "music/art"
        destination.chmod(0o555)
        try:
            self.cli("--album", "Write failure", "--artist", "Liam Dullaghan",
                     "--title", "Rollback Tone", "--art", art, self.tone, success=False)
        finally:
            destination.chmod(0o755)
        self.assertEqual(snapshot(self.root), before, "asset-write failure must roll back new audio")

    def test_schema_and_media_failures(self):
        original = self.read()
        bad = json.loads(json.dumps(original))
        bad["playlists"] = [{"id": "bad-list", "title": "Bad", "tracks": ["missing"]}]
        self.save(bad)
        self.assertIn("unknown track", self.check(success=False).stdout)
        bad = json.loads(json.dumps(original))
        bad["tracks"].append(dict(bad["tracks"][0]))
        self.save(bad)
        self.assertIn("Duplicate tracks id", self.check(success=False).stdout)
        bad = json.loads(json.dumps(original))
        bad["tracks"][0]["duration"] += 1
        self.save(bad)
        self.assertIn("differs from ffprobe", self.check(success=False).stdout)
        self.save(original)
        art = self.root / "music/art/making-history-600.jpg"
        shutil.copyfile(self.root / "music/art/making-history-300.jpg", art)
        self.assertIn("expected 600", self.check(success=False).stdout)
        shutil.copyfile(self.fixture / "music/art/making-history-600.jpg", art)
        (self.root / "music/lyrics/radio-verona.txt").write_bytes(b"\xff")
        self.assertIn("UTF-8", self.check(success=False).stdout)
        (self.root / "music/lyrics/radio-verona.txt").write_bytes((self.fixture / "music/lyrics/radio-verona.txt").read_bytes())
        (self.root / "music/audio/what-if-we-win.mp3").unlink()
        self.assertIn("Missing file", self.check(success=False).stdout)

    def test_pages_size_limits_with_sparse_files(self):
        huge = self.root / "oversize.bin"
        with huge.open("wb") as handle:
            handle.truncate(95_000_001)
        self.assertIn("95 MB", self.check(success=False).stdout)
        huge.unlink()
        for n in range(10):
            with (self.root / f"size-{n}.bin").open("wb") as handle:
                handle.truncate(80_000_000)
        result = self.check()
        self.assertIn("above 800 MB", result.stdout)

    def test_external_base_urls(self):
        data = self.read()
        with http_site(self.root) as base:
            for key in ("audioBase", "artBase", "lyricsBase"):
                data[key] = base
            self.save(data)
            self.assertIn("Externally hosted media:", self.check().stdout)
            self.assertIn("Remote asset NOT verified", self.check("--offline").stdout)
            self.cli("--catalog", "making-history", "--track", "1", self.tone)
            self.assertTrue((self.root / "music/audio/radio-verona.mp3").is_file())
            self.assertIn("PASS:", self.check().stdout)

    @unittest.skipUnless(os.environ.get("MUSIC_REPRO_SOURCE"), "set MUSIC_REPRO_SOURCE to the privately held track-2 source")
    def test_original_source_reproduction(self):
        reference = json.loads((ROOT / "music/library.json").read_text())
        original = next((t for t in reference["tracks"] if t["id"] == "what-if-we-win"), None)
        if original is None:
            self.skipTest("The current release no longer includes the reference track-2 recording")
        reference["tracks"] = [original]
        reference["albums"] = [a for a in reference["albums"] if a["id"] == original["album"]]
        reference["playlists"] = []
        self.save(reference)
        expected = self.root / "music" / original["src"]
        expected.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / "music" / original["src"], expected)
        old_bytes, old_probe = expected.read_bytes(), probe(expected)
        source = Path(os.environ["MUSIC_REPRO_SOURCE"])
        self.cli("--catalog", "making-history", "--track", "2", "--replace", source)
        new_probe = probe(expected)
        source_stream = next(s for s in probe(source)["streams"] if s["codec_type"] == "audio")
        if can_copy_mp3(source_stream):
            self.assertEqual({k: v for k, v in self.read()["tracks"][0].items() if k != "duration"},
                             {k: v for k, v in original.items() if k != "duration"})
            self.assertEqual(audio_packets(expected), audio_packets(source))
            for key in ("codec_name", "sample_rate", "channels", "bit_rate"):
                self.assertEqual(new_probe["streams"][0][key], source_stream[key])
        else:
            self.assertEqual(self.read()["tracks"][0], original)
            for key in ("codec_name", "sample_rate", "channels", "bit_rate", "duration"):
                self.assertEqual(new_probe["streams"][0][key], old_probe["streams"][0][key])
        self.assertEqual(new_probe["format"]["tags"], old_probe["format"]["tags"])
        print(f"\nTrack-2 reproduction: entry/parameters/tags checked; audio copied = {can_copy_mp3(source_stream)}; byte-identical MP3 = {expected.read_bytes() == old_bytes}; SHA256 = {hashlib.sha256(expected.read_bytes()).hexdigest()}")
        self.assertIn("PASS:", self.check().stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
