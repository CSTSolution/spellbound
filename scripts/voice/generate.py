"""Make the pre-voiced clips listed in a job file.

Usage: python scripts/voice/generate.py <job.json>

The job is written by scripts/voice/generate.ts. This step does not download
anything and never writes the manifest. Each clip is written to a temporary
file in its folder and renamed, so a stopped run leaves no half-written .mp3.
Refs: VOICE-1.3, VOICE-1.10, design 3.5.
"""

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "voice-worker"))

import voice_core  # noqa: E402


def main() -> int:
    if len(sys.argv) != 2:
        sys.stderr.write("usage: generate.py <job.json>\n")
        return 2
    with open(sys.argv[1], encoding="utf-8") as fh:
        job = json.load(fh)

    clips = job["clips"]
    if not clips:
        return 0

    from kokoro_onnx import Kokoro  # imported late; needs the model files

    kokoro = Kokoro(job["modelPath"], job["voicesPath"])

    def synth(text, voice, speed, lang):
        return kokoro.create(text, voice=voice, speed=speed, lang=lang)

    folders = {"word": job["outDirWords"], "letter": job["outDirLetters"]}
    for folder in folders.values():
        os.makedirs(folder, exist_ok=True)

    total = len(clips)
    for index, clip in enumerate(clips, start=1):
        kind, name = clip["kind"], clip["name"]
        try:
            data = voice_core.make_clip(synth, kind, name)
            target = os.path.join(folders[kind], name + ".mp3")
            tmp = target + ".tmp"
            with open(tmp, "wb") as out:
                out.write(data)
            os.replace(tmp, target)
        except Exception:  # noqa: BLE001 - name only, no stack trace
            sys.stderr.write(f"failed: {kind} {name}\n")
            return 1
        sys.stdout.write(f"[{index}/{total}] {kind} {name}\n")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
