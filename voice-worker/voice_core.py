"""Shared voice rules for the build-time generator and the runtime worker.

One code path means a custom word sounds like a built-in word (VOICE-3.8).
Only the standard library is needed here; the synthesiser, the encoder runner
and the encoder are injected so unit tests need no model and no ffmpeg.
"""

from __future__ import annotations

import re
import subprocess
import sys
from array import array
from typing import Callable, Iterable, Sequence

# Keep in step with shared/logic/voice-plan.ts (a test compares the manifest).
VOICE = "af_heart"
SPEED = 0.9
LANG = "en-us"
PAD_MS = 120

# Use fullmatch, never match + "$" (a trailing newline would pass "$").
WORD_RE = re.compile(r"[a-z]{1,20}")

MP3_RATE = 24000
MP3_BITRATE = "48k"
LOUDNORM = "loudnorm=I=-19:TP=-2:LRA=7"

Synth = Callable[[str, str, float, str], "tuple[Sequence[float], int]"]
Encode = Callable[[Sequence[float], int], bytes]


def text_for(kind: str, name: str) -> str:
    """Text to speak. A letter is spoken as "A." so it reads as the letter name."""
    if kind == "word":
        return name
    if kind == "letter":
        return name.upper() + "."
    raise ValueError("unknown clip kind")


def pad(samples: Iterable[float], rate: int, ms: int = PAD_MS) -> list[float]:
    """Add `ms` of silence at both ends."""
    n = round(rate * ms / 1000)
    return [0.0] * n + [float(s) for s in samples] + [0.0] * n


def ffmpeg_command(rate: int) -> list[str]:
    return [
        "ffmpeg",
        "-hide_banner",
        "-loglevel", "error",
        "-f", "s16le",
        "-ar", str(rate),
        "-ac", "1",
        "-i", "-",
        "-af", LOUDNORM,
        "-ac", "1",
        "-ar", str(MP3_RATE),
        "-c:a", "libmp3lame",
        "-b:a", MP3_BITRATE,
        "-f", "mp3",
        "-",
    ]


def to_pcm16(samples: Iterable[float]) -> bytes:
    pcm = array(
        "h",
        (max(-32768, min(32767, int(round(s * 32767)))) for s in samples),
    )
    if pcm.itemsize != 2:  # pragma: no cover - defensive
        raise RuntimeError("unexpected sample size")
    if sys.byteorder == "big":  # pragma: no cover
        pcm.byteswap()
    return pcm.tobytes()


def encode_mp3(samples: Sequence[float], rate: int, run=subprocess.run) -> bytes:
    """Encode float samples (-1..1, mono) to MP3 bytes with ffmpeg."""
    result = run(
        ffmpeg_command(rate),
        input=to_pcm16(samples),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if result.returncode != 0 or not result.stdout:
        raise RuntimeError("encode failed")
    return bytes(result.stdout)


def make_clip(synth: Synth, kind: str, name: str, encode: Encode = encode_mp3) -> bytes:
    """Make one MP3 clip: speak, pad, encode."""
    samples, rate = synth(text_for(kind, name), VOICE, SPEED, LANG)
    return encode(pad(samples, rate), rate)
