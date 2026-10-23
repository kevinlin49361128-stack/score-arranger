"""Compile score-only references using the existing engine, never timing labels."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

from music21 import converter, tempo

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
OUT = HERE / "artifacts"
DATA = ROOT / "test-data/real-classical-20261023"


def main() -> None:
    OUT.mkdir(exist_ok=True)
    for movement in (2, 6):
        source = DATA / f"scores-bwv1002_mov{movement}.mxl"
        score = converter.parse(source)
        assert len(score.parts) == 1 and score.parts[0].partName == "Violin"
        # Identical route policy to current product: simple repeats only.
        compiled = score.expandRepeats() if movement == 2 else score
        marks = list(score.recurse().getElementsByClass(tempo.MetronomeMark))
        quarter_bpm = float(marks[0].getQuarterBPM())
        events: list[dict[str, Any]] = []
        part = compiled.parts[0]
        for ordinal, measure in enumerate(part.getElementsByClass("Measure")):
            for index, event in enumerate(measure.recurse().notes):
                assert len(event.pitches) == 1
                events.append({
                    "id": f"{hashlib.sha256(source.read_bytes()).hexdigest()[:12]}:Violin:{ordinal}:{index}",
                    "measure": int(measure.number),
                    "measure_ordinal": ordinal,
                    "quarter": float(event.getOffsetInHierarchy(part)),
                    "duration_quarter": float(event.duration.quarterLength),
                    "midi": int(event.pitches[0].midi),
                })
        payload = {
            "movement": movement, "part": "Violin", "staff_count": 1,
            "source": str(source.relative_to(ROOT)),
            "source_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
            "quarter_bpm": quarter_bpm,
            "route": "simple_repeats" if movement == 2 else "single_pass_unsupported_volta_diagnostic",
            "safe_for_accompaniment": movement == 2,
            "warning": None if movement == 2 else "Complex endings unsupported by current product; full 60s diagnostic only.",
            "events": events,
            "timing_source": "known score only; no recorded audio or estimated alignment read by compiler",
        }
        (OUT / f"score-mov{movement}.json").write_text(json.dumps(payload, indent=2) + "\n")
        print(movement, len(events), quarter_bpm, payload["route"])


if __name__ == "__main__":
    main()
