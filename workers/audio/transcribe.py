"""One request per process. Read mono 16 kHz PCM16LE and return only final text."""

import json
from pathlib import Path
import sys

MODEL = Path(__file__).resolve().parents[2] / "dist" / "asr" / "model"
RATE = 16_000
MAX_BYTES = RATE * 2 * 30


def recognize(pcm: bytes) -> str:
    if len(pcm) > MAX_BYTES or len(pcm) % 2:
        raise ValueError("Invalid PCM length")
    # No meaningful phrase fits in 100 ms. Avoid passing tiny inputs to the encoder.
    if len(pcm) < RATE * 2 // 10 or not any(pcm):
        return ""

    import numpy as np
    import sherpa_onnx

    model = MODEL / "model.int8.onnx"
    tokens = MODEL / "tokens.txt"
    if not (model.is_file() and tokens.is_file()):
        raise FileNotFoundError("Missing local model")
    recognizer = sherpa_onnx.OfflineRecognizer.from_zipformer_ctc(
        model=str(model), tokens=str(tokens), sample_rate=RATE, num_threads=2
    )
    stream = recognizer.create_stream()
    stream.accept_waveform(RATE, np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0)
    recognizer.decode_stream(stream)
    return stream.result.text.strip()


if __name__ == "__main__":
    try:
        text = recognize(sys.stdin.buffer.read(MAX_BYTES + 1))
    except Exception:
        # No audio, partial transcript or device details in server logs.
        sys.exit("Local recognition failed. Check PCM format, packages and model.")
    # ASCII JSON also works with a non-UTF-8 Windows console.
    print(json.dumps({"text": text}))
