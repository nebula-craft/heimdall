"""Read mono 16 kHz PCM16LE and return only final text."""

import json
from pathlib import Path
import struct
import sys

MODEL = Path(__file__).resolve().parents[2] / "dist" / "asr" / "model"
RATE = 16_000
MAX_BYTES = RATE * 2 * 30


def create_recognizer():
    import sherpa_onnx

    model = MODEL / "model.int8.onnx"
    tokens = MODEL / "tokens.txt"
    if not (model.is_file() and tokens.is_file()):
        raise FileNotFoundError("Missing local model")
    return sherpa_onnx.OfflineRecognizer.from_zipformer_ctc(
        model=str(model), tokens=str(tokens), sample_rate=RATE, num_threads=2
    )


def recognize(pcm: bytes, recognizer=None) -> str:
    if len(pcm) > MAX_BYTES or len(pcm) % 2:
        raise ValueError("Invalid PCM length")
    # No meaningful phrase fits in 100 ms. Avoid passing tiny inputs to the encoder.
    if len(pcm) < RATE * 2 // 10 or not any(pcm):
        return ""

    if recognizer is None:
        recognizer = create_recognizer()
    import numpy as np

    stream = recognizer.create_stream()
    stream.accept_waveform(RATE, np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0)
    recognizer.decode_stream(stream)
    return stream.result.text.strip()


def read_exact(stream, length):
    chunks = bytearray()
    while len(chunks) < length:
        part = stream.read(length - len(chunks))
        if not part:
            return None if not chunks else bytes(chunks)
        chunks.extend(part)
    return bytes(chunks)


def process_frame(source, sink, recognizer):
    # Drop references to PCM, decoded text and JSON before blocking on the next header.
    header = read_exact(source, 4)
    if header is None:
        return 0
    if len(header) != 4:
        return 2
    length = struct.unpack("<I", header)[0]
    if length > MAX_BYTES or length % 2:
        return 2
    pcm = read_exact(source, length)
    if pcm is None or len(pcm) != length:
        return 2
    try:
        result = {"text": recognize(pcm, recognizer)}
    except Exception:
        result = {"error": True}
    sink.write(json.dumps(result, ensure_ascii=True) + "\n")
    sink.flush()
    return None


def persistent():
    try:
        import numpy  # Load native modules during worker startup, before the first user request.

        recognizer = create_recognizer()
        sys.stdout.write('{"ready":true}\n')
        sys.stdout.flush()
    except Exception:
        sys.stdout.write('{"ready":false}\n')
        sys.stdout.flush()
        return 1

    while (status := process_frame(sys.stdin.buffer, sys.stdout, recognizer)) is None:
        pass
    return status


if __name__ == "__main__" and "--persistent" in sys.argv[1:]:
    sys.exit(persistent())


if __name__ == "__main__":
    try:
        text = recognize(sys.stdin.buffer.read(MAX_BYTES + 1))
    except Exception:
        # No audio, partial transcript or device details in server logs.
        sys.exit("Local recognition failed. Check PCM format, packages and model.")
    # ASCII JSON also works with a non-UTF-8 Windows console.
    print(json.dumps({"text": text}))
