"""Optional macOS probe. Synthetic voices only, no microphone or saved recordings."""

from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import wave

from transcribe import RATE, create_recognizer, recognize


def speak(target, voice, speed, sentence):
    subprocess.run([
        "say", "-v", voice, "-r", str(speed), "--file-format=WAVE",
        "--data-format=LEI16@16000", "-o", str(target), sentence,
    ], check=True)
    with wave.open(str(target)) as source:
        if source.getparams()[:3] != (1, 2, RATE) or not source.getnframes():
            raise ValueError("Expected nonempty 16 kHz mono PCM16")
        return source.readframes(source.getnframes())


def evaluate():
    voices = [line.rsplit("zh_", 1)[0].strip() for line in
              subprocess.check_output(["say", "-v", "?"], text=True).splitlines()
              if "zh_CN" in line or "zh_TW" in line and line.startswith("Meijia ")]
    shortlist = ["Tingting", "Meijia", "Eddy", "Grandpa", "Flo", "Reed", "Sandy", "Grandma"]
    voices = [voice for voice in voices if voice.split()[0] in shortlist]
    if not voices:
        raise RuntimeError("No compatible Chinese system voices available")
    recognizer = create_recognizer()
    with TemporaryDirectory() as tmp:
        for voice in voices:
            for speed in (125, 155, 200):
                for verb in ("下移", "向下移动", "往下移动"):
                    sentence = verb + "十二，不对，十六像素，手机上别动"
                    pcm = speak(Path(tmp) / "sample.wav", voice, speed, sentence)
                    yield {
                        "voice": voice.split()[0], "speed": speed, "verb": verb,
                        "id": sha256(pcm).hexdigest()[:12],
                        "exact": recognize(pcm, recognizer) == sentence.replace("，", ""),
                    }


if __name__ == "__main__":
    if sys.platform != "darwin":
        sys.exit("Requires macOS say and local Chinese system voices")
    rows = list(evaluate())
    if "--details" in sys.argv:
        print(json.dumps(rows, ensure_ascii=False))
    else:
        for verb in ("下移", "向下移动", "往下移动"):
            selected = [row for row in rows if row["verb"] == verb]
            hits = sum(row["exact"] for row in selected)
            print(f"{verb}   {hits}/{len(selected)}")
