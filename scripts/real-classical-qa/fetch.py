"""Fetch only the reviewed public test fixtures; no login, tools or models."""
from __future__ import annotations
import hashlib
import json
from pathlib import Path
import subprocess
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "test-data/real-classical-20261023"
REPORT = ROOT / "docs/real-classical-20261023"
REVISION = "36d687439af24112722e9f0832dfe2157280883c"
BASE = f"https://raw.githubusercontent.com/salu133445/bach-violin-dataset/{REVISION}/"

def main() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    REPORT.mkdir(parents=True, exist_ok=True)
    files: list[dict[str, object]] = []
    for suffix in ["README", "audio.csv", "info.csv", "audio/john-garner/LICENSE", "scores/LICENSE"]:
        files.append({"file": "sources/" + suffix.replace("/", "-"), "url": BASE + "bach-violin/" + suffix, "role": "provenance"})
    for movement in [2, 6]:
        name = f"john-garner_bwv1002_mov{movement}"
        for folder, filename in [("audio/john-garner", name + ".mp3"), ("alignments/john-garner", name + ".csv"), ("notes/john-garner", name + ".csv"), ("scores/bwv1002", f"bwv1002_mov{movement}.mxl")]:
            files.append({"file": ("violin-" if folder.startswith("audio") else folder.split('/')[0] + "-") + filename, "url": BASE + "bach-violin/" + folder + "/" + filename, "role": folder.split('/')[0], "license": "CC BY 3.0 (John Garner)" if not folder.startswith("scores") else "Public Domain (dataset declaration)", "work": f"Bach BWV 1002 movement {movement}"})
    archive = json.loads((DATA / "sources/goldberg.json").read_text())
    for item in archive["files"]:
        name = item["name"]
        if ("05 Variatio 4 " in name and name.endswith((".mp3", ".flac"))) or name.endswith("- open-goldberg-variations.pdf"):
            files.append({"file": "piano-var4" + Path(name).suffix if not name.endswith(".pdf") else "goldberg-score.pdf", "url": "https://archive.org/download/OpenGoldbergVariations/" + quote(name), "role": "audio" if not name.endswith(".pdf") else "score-pdf", "license": "CC0 1.0", "work": "Bach Goldberg Variations BWV 988, Variatio 4", "performer": "Kimiko Ishizaka", "expected_bytes": int(item["size"])})
    for item in files:
        target = DATA / str(item["file"])
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists():
            subprocess.run(["curl", "-fLsS", "--max-time", "120", str(item["url"]), "-o", str(target)], check=True)
        raw = target.read_bytes()
        if item.get("expected_bytes") and len(raw) != item["expected_bytes"]:
            raise ValueError(f"Wrong size: {target}")
        item["bytes"] = len(raw)
        item["sha256"] = hashlib.sha256(raw).hexdigest()
        print(target.name, len(raw), flush=True)
    (REPORT / "sources.json").write_text(json.dumps({"dataset_revision": REVISION, "files": files, "recording_reference": "https://opengoldbergvariations.org/", "violin_reference": "https://salu133445.github.io/bach-violin-dataset/download.html", "alignment_status": "Bach violin alignments are estimated, not manually verified ground truth"}, ensure_ascii=False, indent=2) + "\n")

if __name__ == "__main__":
    main()
