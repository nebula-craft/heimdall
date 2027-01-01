"""Run deterministic, in-memory stress cases on the demo's synthetic WAV only."""

import hashlib
import json
import sys
import wave

import numpy as np

if __package__:
    from .transcribe import MODEL, RATE, create_recognizer, recognize
else:
    from transcribe import MODEL, RATE, create_recognizer, recognize

SAMPLE = MODEL.parent / "demo.wav"
REFERENCE = "下移十二不对十六像素手机上别动"


def band_limit(signal, low, high):
    spectrum = np.fft.rfft(signal)
    frequencies = np.fft.rfftfreq(len(signal), d=1 / RATE)
    spectrum[(frequencies < low) | (frequencies > high)] = 0
    return np.fft.irfft(spectrum, n=len(signal))


def cases(signal):
    yield "baseline", signal
    yield "added-zeros", np.pad(signal, (2 * RATE, 3 * RATE))
    yield "gain-minus24dB", signal * 10 ** (-24 / 20)
    narrow = band_limit(signal, 300, 3400)
    yield "band-300-3400", narrow
    yield "band-600-2000", band_limit(signal, 600, 2000)

    # Fix the noise realization across cases. SNR refers to the signal before clipping.
    noise = np.random.default_rng(123).standard_normal(signal.shape)
    for label, clean, snr in (("full", signal, 10), ("band", narrow, 10),
                              ("band", narrow, 5), ("band", narrow, 0)):
        rms = np.sqrt(np.mean(clean ** 2))
        yield f"{label}-snr{snr}dB", clean + noise * (rms * 10 ** (-snr / 20))

    # Negative controls. These have deliberately lost information.
    yield "cut-250ms", signal[RATE // 4:]
    yield "cut-500ms", signal[RATE // 2:]
    # Early releases can leave a valid but unintended command, even after a pause.
    for ms in (1100, 1200, 2300, 2500):
        yield f"prefix-{ms}ms", signal[:ms * RATE // 1000]
    yield "silence", np.zeros(RATE)


def evaluate():
    with wave.open(str(SAMPLE)) as wav:
        if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, RATE):
            raise ValueError("Expected a mono signed 16 kHz PCM16 synthetic WAV")
        if not RATE < wav.getnframes() <= 25 * RATE:
            raise ValueError("Expected 1–25 seconds of synthetic speech")
        pcm = wav.readframes(wav.getnframes())
    recognizer = create_recognizer()
    outputs = {}
    for label, audio in cases(np.frombuffer(pcm, dtype="<i2").astype(float)):
        data = np.clip(np.rint(audio), -32768, 32767).astype("<i2").tobytes()
        outputs[label] = recognize(data, recognizer)
    return {"sample": hashlib.sha256(pcm).hexdigest()[:12], "results": outputs}


if __name__ == "__main__":
    if not SAMPLE.is_file():
        sys.exit("Missing synthetic dist/asr/demo.wav. See workers/audio/README.md")
    report = evaluate()
    if sys.argv[1:] == ["--to-planner"] and not sys.stdout.isatty():
        # The Node test consumes these responses in a private pipe, never its test log.
        print(json.dumps(report, ensure_ascii=True))
    else:
        print("Synthetic sample", report["sample"])
        for case, text in report["results"].items():
            print(case, "exact" if text == REFERENCE else "empty" if not text else "mismatch")
