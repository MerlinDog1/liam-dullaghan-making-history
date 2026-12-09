#!/usr/bin/env python3
"""Loopback-only QA server: static files with byte ranges, no writes."""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
import re
import sys
class Handler(SimpleHTTPRequestHandler):
    def send_head(self):
        self.remaining = None
        path = Path(self.translate_path(self.path))
        range_header = self.headers.get("Range")
        if not range_header or not path.is_file():
            return super().send_head()
        length = path.stat().st_size
        match = re.fullmatch(r"bytes=(\d+)-(\d*)", range_header)
        start = int(match[1]) if match else length
        end = min(int(match[2]), length-1) if match and match[2] else length-1
        if start > end or start >= length:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{length}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Range", f"bytes {start}-{end}/{length}")
        self.send_header("Content-Length", str(end-start+1))
        self.end_headers()
        f = path.open("rb")
        f.seek(start)
        self.remaining = end-start+1
        return f
    def copyfile(self, source, outputfile):
        try:
            if self.remaining is None:
                return super().copyfile(source, outputfile)
            while self.remaining > 0:
                chunk = source.read(min(65536, self.remaining))
                if not chunk: break
                outputfile.write(chunk)
                self.remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
    def log_message(self, fmt, *args):
        pass
port = int(sys.argv[1])
print(f"Serving on 127.0.0.1:{port}", flush=True)
ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
