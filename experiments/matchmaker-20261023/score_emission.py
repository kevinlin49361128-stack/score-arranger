"""Rescore saved 1x trace at completion time, without rerunning or hiding spikes."""
from __future__ import annotations

import bisect
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REPORT = ROOT / "docs/matchmaker-probe-20261023"


def main() -> None:
    baseline = json.loads((REPORT / "baseline.json").read_text())
    results = []
    for movement in (2, 6):
        labels = json.loads((ROOT / f"test-data/real-classical-20261023/follow-mov{movement}.json").read_text())
        old = next(r for r in baseline if r["movement"] == movement)
        trace = list(csv.DictReader((REPORT / f"trace-mov{movement}-wall-clock.csv").open()))
        emitted = [float(r["available_seconds"]) + float(r["completion_lag_ms"])/1000 for r in trace]
        assert all(a <= b for a, b in zip(emitted, emitted[1:]))
        comparisons = []
        for position in old["trace"]:
            truth = next((n for n in labels["notes"] if n["start"] <= position["t"] < n["end"]), None)
            i = bisect.bisect_right(emitted, position["t"]) - 1
            if truth is None or i < 0: continue
            measure = int(trace[i]["measure"])
            comparisons.append({"t": position["t"], "existing_measure": position["measure"],
                "matchmaker_measure": measure, "reference_measure": truth["measure"],
                "estimate_emitted_seconds": emitted[i],
                "source_end_seconds": float(trace[i]["available_seconds"]),
                "existing_error": abs(position["measure"]-truth["measure"]),
                "matchmaker_error": abs(measure-truth["measure"])})
        def summarize(until: float) -> dict[str, object]:
            rows = [r for r in comparisons if r["t"] < until]
            return {"positions": len(rows), **{key: {
                "mean_absolute_measure_difference": sum(r[f"{key}_error"] for r in rows)/len(rows),
                "within_one_measure": sum(r[f"{key}_error"] <= 1 for r in rows)}
                for key in ("existing", "matchmaker")}}
        results.append({"movement": movement, "all": summarize(60),
            "before_first_repeat": summarize(old["firstRepeat"]), "comparisons": comparisons,
            "meaning": "Matchmaker estimates available only after measured Python completion; existing baseline has no measured runtime delay. Not a symmetric end-to-end latency benchmark."})
    (REPORT / "wall-clock-emission-comparison.json").write_text(json.dumps(results, indent=2)+"\n")
    print(json.dumps([{k: v for k, v in r.items() if k != "comparisons"} for r in results], indent=2))


if __name__ == "__main__":
    main()
