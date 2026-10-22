"""安裝隔離的 SMT 整頁鋼琴實驗環境；首次實跑前不啟用 GUI 選項。"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import urllib.request
import venv
import zipfile

CODE = "20d8240c47b4a1851e9a5aa5a0ca3d0ddbc16da8"
MODEL = "PRAIG/smt-fp-grandstaff"
REVISION = "6f8d5c093d218a71117ef51492efc2952adcc217"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.home() / ".score-arranger/omr-engines/smt")
    parser.add_argument("--uv", default="uv")
    args = parser.parse_args()
    root = args.root.expanduser().resolve()
    root.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(root).free < 2 * 1024**3:
        raise SystemExit("請先預留至少 2 GB 空間")
    data = urllib.request.urlopen(f"https://codeload.github.com/antoniorv6/SMT/zip/{CODE}", timeout=120).read()
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        archive.extractall(root)
    repository = root / f"SMT-{CODE}"
    model_dir = root / "model"
    model_dir.mkdir(exist_ok=True)
    hashes = {}
    for name in ("config.json", "model.safetensors", "README.md"):
        content = urllib.request.urlopen(f"https://huggingface.co/{MODEL}/resolve/{REVISION}/{name}", timeout=120).read()
        (model_dir / name).write_bytes(content)
        hashes[name] = hashlib.sha256(content).hexdigest()
    venv.EnvBuilder(with_pip=False).create(root / "venv")
    python = root / "venv" / ("Scripts/python.exe" if __import__("os").name == "nt" else "bin/python")
    subprocess.run([args.uv, "pip", "install", "--no-cache", "--python", str(python),
                    "torch==2.6.0", "transformers==4.54.0", "numpy==1.26.4", "Pillow==11.1.0",
                    "loguru==0.7.3"], check=True)
    config = {"python": str(python), "repository": str(repository), "model_dir": str(model_dir),
              "code_revision": CODE, "model": MODEL, "model_revision": REVISION,
              "model_hashes": hashes, "device": "cpu", "verified": False,
              "unavailable_reason": "環境已安裝，尚未通過實譜推論與轉檔驗證。"}
    (root / "installation.json").write_text(json.dumps(config, ensure_ascii=False, indent=2))
    print(root / "installation.json")


if __name__ == "__main__":
    main()
