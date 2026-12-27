"""Install only the two pinned Zipformer assets. No network requests at runtime."""

import argparse
import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

from transcribe import MODEL

REPO = "csukuangfj/sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16"
REVISION = "220fccc064f49a904d0db9500e4d7e50a9da2490"
ASSETS = {
    "tokens.txt": (13366, "6fed8c6c248516f38e7faa19404b57413e8ce259f1cbc1fa4aebc86eac32fdfd"),
    "model.int8.onnx": (62666860, "32e5f17cc9a77d480f8d94bda97b7cc7a40965b6651b35385813f561a74129c8"),
}


def verified(path: Path) -> bool:
    size, digest = ASSETS[path.name]
    if not path.is_file() or path.stat().st_size != size:
        return False
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


def install(host: str) -> None:
    MODEL.mkdir(parents=True, exist_ok=True)
    for name, (size, _) in ASSETS.items():
        target = MODEL / name
        if not verified(target):
            print(f"Downloading {name} from {host}...", flush=True)
            url = f"https://{host}/{REPO}/resolve/{REVISION}/{name}"
            with TemporaryDirectory(dir=MODEL) as tmp:
                pending = Path(tmp) / name
                with urlopen(url, timeout=60) as r, pending.open("wb") as f:
                    while chunk := r.read(256 * 1024):
                        if f.tell() + len(chunk) > size:
                            raise ValueError("Unexpected file size")
                        f.write(chunk)
                if not verified(pending):
                    raise ValueError("SHA-256 check failed")
                pending.replace(target)
        print(f"Verified {name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mirror", action="store_true", help="Use hf-mirror.com")
    options = parser.parse_args()
    try:
        install("hf-mirror.com" if options.mirror else "huggingface.co")
    except (OSError, ValueError) as exc:
        raise SystemExit(f"Installation failed ({type(exc).__name__}). Check network or retry with --mirror.")
