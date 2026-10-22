"""合成 OMR 評估 — 公有領域 MusicXML → Verovio PDF → Audiveris → 事件級比對。

答案是渲染來源本身, 因此這是「乾淨印刷」的樂觀上限, 不能取代人工核對的
舊掃描 / 管弦樂總譜評估集 (manifest 標 synthetic=true)。

    engine/.venv/bin/python engine/scripts/omr_synth_eval.py [--score NAME ...]
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engine"))

from core.omr import benchmark  # noqa: E402
from core.omr.audiveris import pdf_to_musicxml  # noqa: E402

SAMPLES = ROOT / "engine" / "core" / "sample_scores"
OUT = ROOT / "evaluation" / "omr-synth"
DEFAULT_SCORES = ["bach_bwv269", "bach_bwv277", "bach_chorale_024", "bach_bwv66-6"]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--score", action="append")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    pages = []
    for name in args.score or DEFAULT_SCORES:
        truth = OUT / f"{name}.truth.musicxml"
        shutil.copy(SAMPLES / f"{name}.musicxml", truth)
        pdf = OUT / f"{name}.pdf"
        subprocess.run(
            ["node", str(ROOT / "scripts/omr-synth/render.mjs"), str(truth), str(pdf)],
            check=True, cwd=ROOT,
        )
        start = time.monotonic()
        produced = Path(pdf_to_musicxml(str(pdf), output_dir=str(OUT / f"{name}.audiveris")))
        elapsed = round(time.monotonic() - start, 1)
        pages.append({
            "id": name, "category": "clean-print-synthetic", "reviewed": True, "match_parts_by_index": True,
            "input_pdf": pdf.name, "ground_truth": truth.name,
            "candidates": [{
                "engine": "audiveris",
                "musicxml": str(produced.relative_to(OUT)),
                "elapsed_seconds": elapsed,
            }],
        })
    manifest = OUT / "manifest.json"
    manifest.write_text(json.dumps({"synthetic": True, "pages": pages}, ensure_ascii=False, indent=2))
    result = benchmark.run(manifest)
    (OUT / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
    for row in result["results"]:
        print(row["id"], row["state"], f"exact={row.get('exact_event_f1', 0):.3f}", f"offset_free={row.get('offset_free_f1', 0):.3f}",
              f"missing={row.get('missing_or_changed')}", f"extra={row.get('extra_or_changed')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
