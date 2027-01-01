"""Report the synthetic demo's duration and evaluate.py-compatible PCM identifier."""

import hashlib
import json
import wave


with wave.open("dist/asr/demo.wav") as wav:
    frames = wav.getnframes()
    if wav.getparams()[:3] != (1, 2, 16000) or not 16000 < frames <= 25 * 16000:
        raise ValueError("Expected 1-25 s of mono PCM16 at 16 kHz")
    pcm = wav.readframes(frames)
    if len(pcm) != frames * 2:
        raise ValueError("Incomplete synthetic WAV")
    print(json.dumps({"id": hashlib.sha256(pcm).hexdigest()[:12], "ms": round(frames / 16)}))
