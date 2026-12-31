"""Use the production framing in a real Python process without model downloads."""

from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "workers" / "audio"))
import transcribe

# Distinct outputs make a late result assigned to the next request observable.
replies = iter(["上移八像素", "下移八像素", "下移十二不对十六像素手机上别动"])
transcribe.recognize = lambda pcm, _: next(replies)
print('{"ready":true}', flush=True)
while (status := transcribe.process_frame(sys.stdin.buffer, sys.stdout, None)) is None:
    pass
sys.exit(status)
