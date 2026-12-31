"""Generate missing synthetic demo WAVs on macOS. Never open an input device."""

from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import wave

DEST = Path(__file__).resolve().parents[2] / "dist" / "asr"
SAMPLES = {
    "demo.wav": "下移十二，不对，十六像素，手机上别动",
    "project.wav": "播放器也做了吧，放在右下角",
}


def prepare():
    if sys.platform != "darwin":
        raise SystemExit("This generator uses the macOS Tingting voice. See workers/audio/README.md.")
    DEST.mkdir(parents=True, exist_ok=True)
    for name, text in SAMPLES.items():
        target = DEST / name
        if target.exists():
            print(f"Kept {name}")
            continue
        with TemporaryDirectory(dir=DEST) as folder:
            raw = Path(folder) / "speech.wav"
            subprocess.run(["say", "-v", "Tingting", "-r", "155", "--file-format=WAVE",
                            "--data-format=LEI16@16000", "-o", str(raw), text], check=True)
            # Remove optional macOS FLLR chunks for Chrome's fake capture device.
            with wave.open(str(raw)) as source:
                if source.getparams()[:3] != (1, 2, 16000) or not source.getnframes():
                    raise SystemExit("Missing or empty Tingting output.")
                pcm = source.readframes(source.getnframes())
            with target.open("xb") as file, wave.open(file, "wb") as output:
                output.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
                # Simulate waiting for the first microphone frame before speaking.
                output.writeframes(bytes(16000) + pcm if name == "project.wav" else pcm)
            print(f"Prepared {name}")


if __name__ == "__main__":
    prepare()
