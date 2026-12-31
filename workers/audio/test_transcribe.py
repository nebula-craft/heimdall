"""Exercise the same stdin/stdout contract as the local Node server."""

from io import BytesIO, StringIO
import json
from pathlib import Path
import struct
import subprocess
import sys
import unittest
import wave

if __package__:
    from .transcribe import MAX_BYTES, process_frame
else:
    from transcribe import MAX_BYTES, process_frame

WORKER = Path(__file__).with_name("transcribe.py")
SAMPLE = WORKER.resolve().parents[2] / "dist" / "asr" / "demo.wav"


def run_worker(pcm: bytes):
    return subprocess.run(
        [sys.executable, "-I", str(WORKER)], input=pcm, capture_output=True, timeout=15
    )


class WorkerTests(unittest.TestCase):
    def test_bad_frame_exits_without_decoding(self):
        for frame in (b"\x00", struct.pack("<I", 1), struct.pack("<I", MAX_BYTES + 2),
                      struct.pack("<I", 4) + b"\x00\x00"):
            sink = StringIO()
            self.assertEqual(process_frame(BytesIO(frame), sink, None), 2)
            self.assertEqual(sink.getvalue(), "")

    def test_silence_or_tap(self):
        for data in (b"", b"\xff\x00" * 80, bytes(32000)):
            with self.subTest(size=len(data)):
                result = run_worker(data)
                self.assertEqual(result.returncode, 0)
                self.assertEqual(json.loads(result.stdout), {"text": ""})

    def test_reject_partial_sample_and_overflow(self):
        for data in (b"\xff", bytes(30 * 32000 + 2)):
            with self.subTest(size=len(data)):
                result = run_worker(data)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, b"")

    @unittest.skipUnless(SAMPLE.exists(), "Generate dist/asr/demo.wav as in workers/audio/README.md")
    def test_offline_synthetic_speech(self):
        with wave.open(str(SAMPLE)) as wav:
            self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate()), (1, 2, 16000))
            result = run_worker(wav.readframes(wav.getnframes()))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), {"text": "下移十二不对十六像素手机上别动"})

    @unittest.skipUnless(SAMPLE.exists(), "Generate dist/asr/demo.wav as in workers/audio/README.md")
    def test_persistent_speech_silence_speech_and_eof(self):
        with wave.open(str(SAMPLE)) as wav:
            pcm = wav.readframes(wav.getnframes())
        frames = b"".join(struct.pack("<I", len(p)) + p for p in (pcm, bytes(32000), pcm))
        result = subprocess.run(
            [sys.executable, "-I", str(WORKER), "--persistent"],
            input=frames, capture_output=True, timeout=60,
        )
        self.assertEqual(result.returncode, 0)
        expected = {"text": "下移十二不对十六像素手机上别动"}
        rows = [json.loads(line) for line in result.stdout.splitlines()]
        self.assertTrue(rows == [{"ready": True}, expected, {"text": ""}, expected])


if __name__ == "__main__":
    unittest.main()
