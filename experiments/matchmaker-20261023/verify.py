"""Real-prefix causality and unchanged-source verification; no timing labels."""
from __future__ import annotations

import hashlib
import csv
import json
from pathlib import Path

import runtime
import numpy as np

from adapter import CausalChroma, MatchmakerAdapter, PCMChunk, PCMStream
from replay import CONFIG, reference

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
REPORT = ROOT / "docs/matchmaker-probe-20261023"


def main() -> None:
    checks = []
    for movement in (2, 6):
        pcm = np.fromfile(HERE / f"artifacts/mov{movement}-48k.f32", dtype="<f4")
        score = json.loads((HERE / f"artifacts/score-mov{movement}.json").read_text())
        feature = CausalChroma(CONFIG)
        ref, ref_q = reference(score, feature)
        onsets = np.unique(np.asarray([e["quarter"] for e in score["events"]], np.float32))
        def run(samples: np.ndarray) -> list[tuple[int, float]]:
            adapter = MatchmakerAdapter(ref, ref_q, onsets, CONFIG)
            stream = PCMStream(feature)
            return [(frame.end_sample, adapter.push(frame)["traversal_quarter"])
                    for seq, start in enumerate(range(0, len(samples), CONFIG.hop))
                    for frame in stream.push(PCMChunk(1, seq, start, 48000,
                                                       samples[start:start+CONFIG.hop].copy()))]
        original = run(pcm)
        with (REPORT / f"trace-mov{movement}-fast.csv").open() as f:
            previous = [(int(r["source_end_sample"]), float(r["traversal_quarter"])) for r in csv.DictReader(f)]
        assert original == previous, "Contract hardening changed a previously valid replay"
        altered = pcm.copy()
        cutoff = 30*48000
        altered[cutoff:] = np.random.default_rng(20261023).normal(0, .5, len(pcm)-cutoff)
        poisoned = run(altered)
        before = [r for r in original if r[0] <= cutoff]
        other = [r for r in poisoned if r[0] <= cutoff]
        assert before == other
        checks.append({"movement": movement, "unchanged_prefix_seconds": 30,
                       "prefix_estimates_identical": len(before),
                       "valid_replay_estimates_match_saved_run": len(original),
                       "future_tail": "30–60 seconds replaced with seeded noise; synthetic negative control"})
    sources = json.loads((ROOT / "docs/real-classical-20261023/sources.json").read_text())
    unchanged = []
    for row in sources["files"]:
        path = ROOT / "test-data/real-classical-20261023" / row["file"]
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        assert digest == row["sha256"], path
        unchanged.append({"path": str(path.relative_to(ROOT)), "sha256": digest})
    product = json.loads((REPORT / "product-snapshot.json").read_text())
    assert all(hashlib.sha256((ROOT / p).read_bytes()).hexdigest() == sha for p, sha in product.items())
    result = {"status": "pass", "future_poisoning": checks, "original_files_unchanged": unchanged,
              "product_files_match_checkpoint": len(product),
              "product_checkpoint_note": "checkpoint taken during this isolated experiment; previous pending edits preserved",
              "runtime_network_attempts": runtime.network_attempts}
    (REPORT / "verification.json").write_text(json.dumps(result, indent=2)+"\n")
    print(json.dumps({k: v for k, v in result.items() if k != "original_files_unchanged"}, indent=2))


if __name__ == "__main__":
    main()
