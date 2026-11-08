# Pre-voiced clips

The clips in this folder and in `../letters/` are made by a script, not by hand.
They are committed to git. The model weights are not.

## Make or update the clips

Run this on a machine that has the Kokoro model files, Python 3.12 with
`kokoro-onnx`, and `ffmpeg`:

```
export VOICE_PYTHON=/path/to/python3.12
export KOKORO_MODEL_DIR=/path/to/folder/with/model/files
npm run voice:generate
```

- `VOICE_PYTHON` is the Python 3.12 that has `kokoro-onnx`.
- `KOKORO_MODEL_DIR` is the folder with `kokoro-v1.0.onnx` and `voices-v1.0.bin`.
  Other file names can be set with `KOKORO_MODEL_FILE` and `KOKORO_VOICES_FILE`.
- The script only makes the clips that are missing or out of date. If nothing
  changed it prints `up to date`.
- `npm run voice:generate -- --force` makes every clip again.
- Files that are no longer needed (for example a word that left a pack) are deleted.

## What is made

- One clip for each word in the built-in packs: `words/<word>.mp3`.
  The name is the word in lowercase letters only (a to z).
- One clip for each letter a to z: `../letters/<letter>.mp3`.
- `../voice-manifest.json` lists the voice, speed, model and all clips.
  The script writes it last, only when every clip was made.

## Format

- MP3, mono, 24 kHz, 48 kbps.
- Voice `af_heart`, speed 0.9.
- 120 ms of silence at the start and at the end.
- All clips have the same loudness.
- Each clip is at most 100 KB. All clips together are under 3 MB.

Credits are in `../NOTICE.txt`.
