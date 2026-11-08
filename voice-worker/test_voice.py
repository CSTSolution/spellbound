"""Unit tests for voice_core and worker. No model, network, socket or ffmpeg.

Run from the repository root:
    python -m unittest discover -s voice-worker -p "test_voice.py"
"""

import os
import random
import string
import sys
import threading
import unittest
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import voice_core  # noqa: E402
import worker  # noqa: E402

PORT = 8790
HOST = f"127.0.0.1:{PORT}"


def fake_synth_factory(calls=None, rate=24000, samples=None):
    data = samples if samples is not None else [0.5, -0.5, 0.25]

    def synth(text, voice, speed, lang):
        if calls is not None:
            calls.append((text, voice, speed, lang))
        return data, rate

    return synth


def fake_encode(samples, rate):
    return b"\xff\xfb" + bytes([len(samples) % 256])


class TextForTests(unittest.TestCase):
    def test_letters(self):
        for c in string.ascii_lowercase:
            self.assertEqual(voice_core.text_for("letter", c), c.upper() + ".")

    def test_word(self):
        self.assertEqual(voice_core.text_for("word", "ghost"), "ghost")

    def test_unknown_kind(self):
        with self.assertRaises(ValueError):
            voice_core.text_for("sentence", "x")


class PadTests(unittest.TestCase):
    def test_pad_length_and_zeros(self):
        for rate in (8000, 16000, 22050, 24000, 44100):
            n = round(rate * voice_core.PAD_MS / 1000)
            out = voice_core.pad([0.5, 0.25], rate)
            self.assertEqual(len(out), 2 * n + 2)
            self.assertTrue(all(v == 0.0 for v in out[:n]))
            self.assertTrue(all(v == 0.0 for v in out[-n:]))
            self.assertEqual(out[n:n + 2], [0.5, 0.25])


class MakeClipTests(unittest.TestCase):
    def test_encoder_gets_padded_samples(self):
        seen = {}
        calls = []

        def encode(samples, rate):
            seen["samples"] = samples
            seen["rate"] = rate
            return b"MP3"

        out = voice_core.make_clip(fake_synth_factory(calls, 10000, [0.1, 0.2]), "letter", "w", encode)
        self.assertEqual(out, b"MP3")
        self.assertEqual(calls, [("W.", "af_heart", 0.9, "en-us")])
        n = round(10000 * voice_core.PAD_MS / 1000)
        self.assertEqual(seen["rate"], 10000)
        self.assertEqual(len(seen["samples"]), 2 * n + 2)


class EncodeTests(unittest.TestCase):
    def test_command_line_and_pcm(self):
        captured = {}

        def run(cmd, **kwargs):
            captured["cmd"] = cmd
            captured["kwargs"] = kwargs
            return SimpleNamespace(returncode=0, stdout=b"\xff\xfbDATA")

        out = voice_core.encode_mp3([0.0, 1.0, -1.0, 2.0], 24000, run=run)
        self.assertEqual(out, b"\xff\xfbDATA")
        cmd = captured["cmd"]
        self.assertEqual(cmd[0], "ffmpeg")
        for token in ("s16le", "24000", "libmp3lame", "48k", "mp3", "-"):
            self.assertIn(token, cmd)
        self.assertIn("loudnorm=I=-19:TP=-2:LRA=7", cmd)
        self.assertEqual(len(captured["kwargs"]["input"]), 8)  # 4 samples x 2 bytes
        self.assertFalse(captured["kwargs"]["check"])

    def test_failure_raises(self):
        with self.assertRaises(RuntimeError):
            voice_core.encode_mp3([0.0], 24000, run=lambda *a, **k: SimpleNamespace(returncode=1, stdout=b""))
        with self.assertRaises(RuntimeError):
            voice_core.encode_mp3([0.0], 24000, run=lambda *a, **k: SimpleNamespace(returncode=0, stdout=b""))


class WordRegexTests(unittest.TestCase):
    """P11: fixed table plus a seeded random loop."""

    def test_table(self):
        ok = ["a", "cat", "a" * 20]
        bad = ["", "cat\n", "a" * 21, "Cat", "ca t", "cat1", "caf\u00e9", "\uff43\uff41\uff54", "it's", "a-b"]
        for w in ok:
            self.assertIsNotNone(voice_core.WORD_RE.fullmatch(w), w)
        for w in bad:
            self.assertIsNone(voice_core.WORD_RE.fullmatch(w), repr(w))

    def test_seeded_random(self):
        rng = random.Random(1234)
        alphabet = string.ascii_letters + string.digits + " \n'-\u00e9\u0131\uff43"
        for _ in range(2000):
            s = "".join(rng.choice(alphabet) for _ in range(rng.randint(0, 25)))
            expected = 1 <= len(s) <= 20 and all("a" <= ch <= "z" for ch in s)
            self.assertEqual(voice_core.WORD_RE.fullmatch(s) is not None, expected, repr(s))

    def test_text_rules_random(self):
        rng = random.Random(99)
        for _ in range(200):
            c = rng.choice(string.ascii_lowercase)
            self.assertEqual(voice_core.text_for("letter", c), c.upper() + ".")
            n = rng.randint(1, 20)
            w = "".join(rng.choice(string.ascii_lowercase) for _ in range(n))
            self.assertEqual(voice_core.text_for("word", w), w)

    def test_pad_random_rates(self):
        rng = random.Random(7)
        for _ in range(50):
            rate = rng.randint(4000, 48000)
            n = round(rate * voice_core.PAD_MS / 1000)
            out = voice_core.pad([1.0], rate)
            self.assertEqual(len(out), 2 * n + 1)
            self.assertEqual(sum(1 for v in out if v != 0.0), 1)


class HandleTests(unittest.TestCase):
    def call(self, path, host=HOST, lock=None, synth=None, encode=fake_encode, ready=True):
        return worker.handle(
            path, host, PORT, lock or threading.Lock(), synth or fake_synth_factory(), encode, ready
        )

    def test_happy_path(self):
        calls = []
        status, ctype, body = self.call("/synth?word=ghost", synth=fake_synth_factory(calls))
        self.assertEqual((status, ctype), (200, "audio/mpeg"))
        self.assertTrue(body.startswith(b"\xff\xfb"))
        self.assertEqual(calls[0][0], "ghost")

    def test_localhost_host_ok(self):
        self.assertEqual(self.call("/synth?word=cat", host=f"localhost:{PORT}")[0], 200)

    def test_bad_requests_never_reach_synth(self):
        calls = []
        synth = fake_synth_factory(calls)
        paths = [
            "/synth",
            "/synth?word=cat&word=dog",
            "/synth?word=cat&x=1",
            "/synth?x=1",
            "/synth?word=Cat",
            "/synth?word=cat%0A",
            "/synth?word=" + "a" * 21,
            "/synth?word=",
            "/synth?word",
            "/synth?Word=cat",
        ]
        for p in paths:
            status, _, body = self.call(p, synth=synth)
            self.assertEqual(status, 400, p)
            self.assertEqual(body, b'{"error":"bad_request"}')
        self.assertEqual(calls, [])

    def test_wrong_host(self):
        calls = []
        for host in (None, "evil.example", f"evil.example:{PORT}", "127.0.0.1:9999", "127.0.0.1"):
            self.assertEqual(self.call("/synth?word=cat", host=host, synth=fake_synth_factory(calls))[0], 400)
        self.assertEqual(calls, [])

    def test_busy_when_lock_held_and_health_ok(self):
        lock = threading.Lock()
        lock.acquire()
        calls = []
        status, _, body = self.call("/synth?word=cat", lock=lock, synth=fake_synth_factory(calls))
        self.assertEqual((status, body), (503, b'{"error":"busy"}'))
        self.assertEqual(calls, [])
        self.assertEqual(self.call("/health", lock=lock)[0], 200)
        lock.release()

    def test_lock_released_after_success_and_failure(self):
        lock = threading.Lock()
        self.call("/synth?word=cat", lock=lock)
        self.assertFalse(lock.locked())

        def boom(*a):
            raise RuntimeError("secret detail kokoro")

        status, _, body = self.call("/synth?word=cat", lock=lock, synth=boom)
        self.assertEqual((status, body), (500, b'{"error":"failed"}'))
        self.assertNotIn(b"secret", body)
        self.assertFalse(lock.locked())

    def test_health(self):
        self.assertEqual(self.call("/health"), (200, "application/json", b'{"ok":true}'))
        self.assertEqual(self.call("/health", ready=False)[0], 503)

    def test_unknown_path(self):
        self.assertEqual(self.call("/other")[0], 404)


class BindTests(unittest.TestCase):
    def test_loopback_ok(self):
        self.assertEqual(worker.check_bind_host("127.0.0.1"), "127.0.0.1")

    def test_other_hosts_refused(self):
        for host in ("0.0.0.0", "::", "localhost", "192.168.1.5", ""):
            with self.assertRaises(ValueError):
                worker.check_bind_host(host)


if __name__ == "__main__":
    unittest.main()
