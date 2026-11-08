"""Spellbound voice worker: a loopback-only HTTP server around Kokoro.

GET /synth?word=<w>  -> audio/mpeg (one synthesis at a time)
GET /health          -> {"ok":true} when the model is loaded

Only the standard library is used for HTTP. The word is never logged.
Refs: VOICE-3.1 to VOICE-3.9, design D13.
"""

from __future__ import annotations

import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import voice_core  # noqa: E402

DEFAULT_PORT = 8790
LOOPBACK_HOST = "127.0.0.1"

JSON_TYPE = "application/json"
BAD_REQUEST = (400, JSON_TYPE, b'{"error":"bad_request"}')
BUSY = (503, JSON_TYPE, b'{"error":"busy"}')
FAILED = (500, JSON_TYPE, b'{"error":"failed"}')
NOT_FOUND = (404, JSON_TYPE, b'{"error":"not_found"}')
NOT_ALLOWED = (405, JSON_TYPE, b'{"error":"method_not_allowed"}')
HEALTH_OK = (200, JSON_TYPE, b'{"ok":true}')
NOT_READY = (503, JSON_TYPE, b'{"error":"not_ready"}')

Response = "tuple[int, str, bytes]"


def check_bind_host(host: str) -> str:
    """Refuse to start on anything but IPv4 loopback."""
    if host != LOOPBACK_HOST:
        raise ValueError("the worker may only listen on 127.0.0.1")
    return host


def host_allowed(host_header: str | None, port: int) -> bool:
    return host_header in (f"127.0.0.1:{port}", f"localhost:{port}")


def handle(
    path: str,
    host_header: str | None,
    port: int,
    lock: threading.Lock,
    synth,
    encode=voice_core.encode_mp3,
    ready: bool = True,
):
    """Pure-ish request handler: returns (status, content_type, body)."""
    if not host_allowed(host_header, port):
        return BAD_REQUEST
    parts = urlsplit(path)

    if parts.path == "/health":
        return HEALTH_OK if ready else NOT_READY

    if parts.path != "/synth":
        return NOT_FOUND

    params = parse_qs(parts.query, keep_blank_values=True)
    if list(params.keys()) != ["word"] or len(params["word"]) != 1:
        return BAD_REQUEST
    word = params["word"][0]
    if voice_core.WORD_RE.fullmatch(word) is None:
        return BAD_REQUEST
    if not ready:
        return NOT_READY

    if not lock.acquire(blocking=False):
        return BUSY
    try:
        mp3 = voice_core.make_clip(synth, "word", word, encode)
    except Exception:  # noqa: BLE001 - never return exception text
        return FAILED
    finally:
        lock.release()
    return 200, "audio/mpeg", mp3


def make_kokoro_synth(model_path: str, voices_path: str):
    """Load the model once and return a synth callable."""
    from kokoro_onnx import Kokoro  # imported late: tests do not need it

    kokoro = Kokoro(model_path, voices_path)

    def synth(text: str, voice: str, speed: float, lang: str):
        return kokoro.create(text, voice=voice, speed=speed, lang=lang)

    return synth


def make_handler(port: int, lock: threading.Lock, synth, ready: bool):
    class Handler(BaseHTTPRequestHandler):
        server_version = "voice-worker"
        sys_version = ""

        def do_GET(self) -> None:  # noqa: N802
            started = time.monotonic()
            status, ctype, body = handle(
                self.path, self.headers.get("Host"), port, lock, synth, ready=ready
            )
            self._send(status, ctype, body)
            # Status and time only; never the word or the path.
            ms = int((time.monotonic() - started) * 1000)
            sys.stderr.write(f"status={status} ms={ms}\n")

        def _not_allowed(self) -> None:
            self._send(*NOT_ALLOWED)

        do_POST = do_PUT = do_DELETE = do_PATCH = do_HEAD = _not_allowed  # noqa: N815

        def _send(self, status: int, ctype: str, body: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format: str, *args) -> None:  # noqa: A002
            return  # the default line contains the request path

    return Handler


def main() -> None:
    host = check_bind_host(os.environ.get("VOICE_WORKER_HOST", LOOPBACK_HOST))
    port_text = os.environ.get("VOICE_WORKER_PORT", str(DEFAULT_PORT))
    port = int(port_text) if port_text.isdigit() else DEFAULT_PORT

    model_dir = os.environ.get("KOKORO_MODEL_DIR", "")
    model_path = os.path.join(model_dir, os.environ.get("KOKORO_MODEL_FILE", "kokoro-v1.0.onnx"))
    voices_path = os.path.join(model_dir, os.environ.get("KOKORO_VOICES_FILE", "voices-v1.0.bin"))
    if not model_dir or not os.path.isfile(model_path) or not os.path.isfile(voices_path):
        sys.stderr.write("Set KOKORO_MODEL_DIR to the folder with the Kokoro model and voices files\n")
        sys.exit(1)

    synth = make_kokoro_synth(model_path, voices_path)
    lock = threading.Lock()
    server = ThreadingHTTPServer((host, port), make_handler(port, lock, synth, True))
    sys.stderr.write(f"voice worker ready on {host}:{port}\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
