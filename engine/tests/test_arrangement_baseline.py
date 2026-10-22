"""改編品質回歸 — 與 tests/data/arrangement_baseline.json 比對。

分數下降超過容差、或 repair 後 error 數增加即失敗。有意的演算法調整請先確認
品質確實沒變差, 再以 `scripts/arrangement_baseline.py --update` 重寫基準。
約 50 秒, 標 slow 以便日常迭代時略過 (`-m "not slow"`)。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import arrangement_baseline as ab  # noqa: E402

SCORE_TOLERANCE = 0.03
BASELINE = json.loads(ab.BASELINE.read_text())


@pytest.mark.slow
@pytest.mark.parametrize("case", sorted(BASELINE))
def test_arrangement_quality_not_regressed(case: str) -> None:
    score_name, ensemble = case.split("::")
    expected = BASELINE[case]
    actual = ab.measure(score_name, ensemble)
    for key in ("melody_preservation", "harmony_completeness", "playability"):
        assert actual[key] >= expected[key] - SCORE_TOLERANCE, (
            f"{case} {key}: {actual[key]} < 基準 {expected[key]}"
        )
    assert actual["errors_after_repair"] <= expected["errors_after_repair"], (
        f"{case} repair 後 error 增加: "
        f"{actual['errors_after_repair']} > {expected['errors_after_repair']}"
    )
