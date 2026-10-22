"""改編品質回歸基準 — 多曲目 × 多編制的指標快照。

用法:
    .venv/bin/python scripts/arrangement_baseline.py            # 與基準比對
    .venv/bin/python scripts/arrangement_baseline.py --update   # 重寫基準

基準只記錄結構性指標 (quality 三分數、repair 後剩餘 error 數), 不記錄音符,
避免演算法正常演進就整批失效。比對容差見 tests/test_arrangement_baseline.py。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from core.arrangement_model import (  # noqa: E402
    piano_solo_ensemble,
    string_quartet_ensemble,
    violin_piano_ensemble,
)
from core.arranger import arrange  # noqa: E402
from core.parser import parse_musicxml  # noqa: E402
from core.quality import compute_quality  # noqa: E402
from core.repair import collect_issues, repair_loop  # noqa: E402

SAMPLE_DIR = ROOT / "core" / "sample_scores"
BASELINE = ROOT / "tests" / "data" / "arrangement_baseline.json"

SCORES = [
    "bach_bwv66-6",
    "bach_bwv269",
    "bach_chorale_024",
    "bach_bwv1068_2_air",
    "bach_bwv1047_2_andante",
    "bach_bwv846_wtc1_1_prelude",
    "mozart_k156_movement1",
]
ENSEMBLES = {
    "violin_piano": violin_piano_ensemble,
    "string_quartet": string_quartet_ensemble,
    "piano_solo": piano_solo_ensemble,
}


def measure(score_name: str, ensemble: str) -> dict[str, float | int]:
    src = parse_musicxml(str(SAMPLE_DIR / f"{score_name}.musicxml"))
    arr = arrange(src, ENSEMBLES[ensemble]())
    assert arr.target_score is not None
    repair_loop(arr)
    q = compute_quality(src, arr.target_score)
    issues = collect_issues(arr.target_score)
    return {
        "melody_preservation": round(q.melody_preservation, 3),
        "harmony_completeness": round(q.harmony_completeness, 3),
        "playability": round(q.playability, 3),
        "errors_after_repair": sum(
            1 for i in issues if str(getattr(i.severity, "value", i.severity)) == "error"
        ),
    }


def run() -> dict[str, dict[str, float | int]]:
    return {
        f"{s}::{e}": measure(s, e) for s in SCORES for e in ENSEMBLES
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--update", action="store_true")
    args = ap.parse_args()
    result = run()
    if args.update:
        BASELINE.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
        print(f"baseline written: {BASELINE} ({len(result)} cases)")
        return 0
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
