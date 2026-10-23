"""Score-only synthetic reference vs causal REAL recording windows. No playback.

Estimated dataset labels are opened only after the follower pass completes.
Fast replay measures compute cost, not physical microphone latency.
"""
from __future__ import annotations

import argparse
import bisect
import csv
import hashlib
import json
from pathlib import Path
import time
from typing import Any

import runtime
import numpy as np

from adapter import CausalChroma, FeatureConfig, MatchmakerAdapter, PCMChunk, PCMStream

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
ARTIFACTS = HERE / "artifacts"
REPORT = ROOT / "docs/matchmaker-probe-20261023"
CONFIG = FeatureConfig()


def stats(values: list[float]) -> dict[str, float | int]:
    a = np.asarray(values)
    return {"count": len(values), "mean_ms": float(np.mean(a)), "p50_ms": float(np.median(a)),
            "p95_ms": float(np.percentile(a, 95)), "max_ms": float(np.max(a))}


def reference(score: dict[str, Any], feature: CausalChroma) -> tuple[np.ndarray, np.ndarray]:
    """Known score can be read ahead. No performance-derived tempo or pitches."""
    config_hash = hashlib.sha256(json.dumps({"score": score, "feature": CONFIG.digest,
        "renderer": "8-harmonic-1/h-5ms-attack-10ms-release-v1"}, sort_keys=True).encode()).hexdigest()
    cache = ARTIFACTS / f"reference-{config_hash}.npz"
    if cache.exists():
        data = np.load(cache)
        return data["features"], data["quarters"]
    qps = score["quarter_bpm"] / 60
    duration = max(e["quarter"] + e["duration_quarter"] for e in score["events"]) / qps + .1
    pcm = np.zeros(int(np.ceil(duration * CONFIG.sample_rate)), np.float32)
    for event in score["events"]:
        start = round(event["quarter"] / qps * CONFIG.sample_rate)
        end = round((event["quarter"] + event["duration_quarter"]) / qps * CONFIG.sample_rate)
        t = np.arange(end - start, dtype=np.float64) / CONFIG.sample_rate
        hz = 440 * 2 ** ((event["midi"] - 69) / 12)
        envelope = np.minimum(1, t / .005) * np.minimum(1, (end - start - np.arange(end-start)) / (CONFIG.sample_rate*.010))
        wave = sum(np.sin(2*np.pi*hz*h*t) / h for h in range(1, 9) if hz*h < CONFIG.sample_rate/2)
        pcm[start:end] += (.12 * wave * envelope).astype(np.float32)
    vectors, quarters = [], []
    for end in range(CONFIG.window, len(pcm)+1, CONFIG.hop):
        vectors.append(feature(pcm[end-CONFIG.window:end]))
        quarters.append((end-CONFIG.window/2) / CONFIG.sample_rate * qps)
    features, mapping = np.asarray(vectors, np.float32), np.asarray(quarters, np.float32)
    np.savez_compressed(cache, features=features, quarters=mapping)
    return features, mapping


def run(movement: int, *, wall_clock: bool = False, duration: float = 60) -> dict[str, Any]:
    score = json.loads((ARTIFACTS / f"score-mov{movement}.json").read_text())
    feature = CausalChroma(CONFIG)
    prepared_at = time.perf_counter()
    ref, ref_q = reference(score, feature)
    onsets = np.unique(np.asarray([e["quarter"] for e in score["events"]], np.float32))
    adapter = MatchmakerAdapter(ref, ref_q, onsets, CONFIG)
    stream = PCMStream(feature)
    pcm_path = ARTIFACTS / f"mov{movement}-48k.f32"
    pcm = np.memmap(pcm_path, mode="r", dtype="<f4")
    prepare_seconds = time.perf_counter() - prepared_at
    count = min(len(pcm), round(duration*CONFIG.sample_rate))
    trace, feature_ms, step_ms, totals, lags, completion_lags = [], [], [], [], [], []
    start_clock = time.perf_counter()
    deadline_misses = 0
    for seq, start in enumerate(range(0, count, CONFIG.hop)):
        end = min(start+CONFIG.hop, count)
        # Only this newly available chunk is exposed. No centered future padding.
        if wall_clock:
            remaining = start_clock + end/CONFIG.sample_rate - time.perf_counter()
            if remaining > 0: time.sleep(remaining)
        work_start = time.perf_counter()
        lag_ms = max(0, (work_start - start_clock - end/CONFIG.sample_rate)*1000) if wall_clock else 0
        frames = stream.push(PCMChunk(1, seq, start, CONFIG.sample_rate, pcm[start:end].copy()))
        feature_done = time.perf_counter()
        for frame in frames:
            assert frame.end_sample <= end
            estimate = adapter.push(frame)
            finished = time.perf_counter()
            event_index = min(len(score["events"])-1, max(0, bisect.bisect_right(
                [e["quarter"] for e in score["events"]], estimate["traversal_quarter"]) - 1))
            estimate.update({"measure": score["events"][event_index]["measure"],
                             "occurrence_id": score["events"][event_index]["id"],
                             "rms": frame.rms,
                             "feature_ms": (feature_done-work_start)*1000,
                             "step_ms": (finished-feature_done)*1000,
                             "compute_ms": (finished-work_start)*1000,
                             "dispatch_lag_ms": lag_ms,
                             "completion_lag_ms": max(0, (finished-start_clock-frame.available_seconds)*1000) if wall_clock else None})
            trace.append(estimate)
            feature_ms.append(estimate["feature_ms"]); step_ms.append(estimate["step_ms"])
            totals.append(estimate["compute_ms"])
            if wall_clock:
                lags.append(lag_ms); completion_lags.append(estimate["completion_lag_ms"])
                deadline_misses += int(estimate["completion_lag_ms"] > CONFIG.hop/CONFIG.sample_rate*1000)
    elapsed = time.perf_counter()-start_clock
    # This is the first read of evaluation timing labels in this process path.
    labels_path = ROOT / f"test-data/real-classical-20261023/follow-mov{movement}.json"
    labels = json.loads(labels_path.read_text())
    baseline = next(row for row in json.loads((REPORT / "baseline.json").read_text()) if row["movement"] == movement)
    assert [(e["midi"], e["measure"]) for e in score["events"]] == [(e["midi"], e["measure"]) for e in baseline["plan"]]
    available_times = [r["available_seconds"] for r in trace]
    comparisons = []
    for old in baseline["trace"]:
        if old["t"] >= duration: continue
        truth = next((n for n in labels["notes"] if n["start"] <= old["t"] < n["end"]), None)
        index = bisect.bisect_right(available_times, old["t"]) - 1
        if truth is None or index < 0: continue
        new = trace[index]
        comparisons.append({"t": old["t"], "estimated_reference_measure": truth["measure"],
                            "existing_measure": old["measure"], "matchmaker_measure": new["measure"],
                            "existing_absolute_measure_difference": abs(old["measure"]-truth["measure"]),
                            "matchmaker_absolute_measure_difference": abs(new["measure"]-truth["measure"]),
                            "matchmaker_source_end_seconds": new["available_seconds"],
                            "traversal_quarter": new["traversal_quarter"]})
    def summarize(until: float) -> dict[str, Any]:
        rows = [r for r in comparisons if r["t"] < until]
        result: dict[str, Any] = {"positions": len(rows)}
        for key in ("existing", "matchmaker"):
            errors = [r[f"{key}_absolute_measure_difference"] for r in rows]
            result[key] = {"mean_absolute_measure_difference": float(np.mean(errors)) if errors else None,
                           "within_one_measure": sum(e <= 1 for e in errors)}
        return result
    mode = "wall-clock" if wall_clock else "fast"
    fields = list(trace[0])
    with (REPORT / f"trace-mov{movement}-{mode}.csv").open("w") as output:
        writer = csv.DictWriter(output, fieldnames=fields); writer.writeheader(); writer.writerows(trace)
    result = {"movement": movement, "mode": mode, "duration_seconds": count/CONFIG.sample_rate,
        "feature_config": CONFIG.__dict__, "feature_hash": CONFIG.digest, "frames": len(trace),
        "source_pcm_sha256": hashlib.sha256(pcm_path.read_bytes()).hexdigest(),
        "source_score_sha256": score["source_sha256"], "reference_frames": len(ref),
        "reference": "known score only, synthetic 8-harmonic wave; not a real performance",
        "score_route": score["route"], "safe_for_accompaniment": False,
        "warning": score["warning"], "confidence": "not calibrated or implemented; shadow estimates only",
        "preparation_seconds": prepare_seconds, "loop_wall_seconds": elapsed,
        "feature_compute": stats(feature_ms), "step_compute": stats(step_ms), "combined_compute": stats(totals),
        "dispatch_lag": stats(lags) if lags else None,
        "completion_lag": stats(completion_lags) if completion_lags else None,
        "deadline_misses": deadline_misses if wall_clock else None,
        "deadline_denominator": len(trace) if wall_clock else None,
        "queue": "single-process synchronous consumer, at most one newly read PCM chunk; no IPC/browser queue measured",
        "source_gaps": stream.gaps, "runtime_network_attempts": runtime.network_attempts,
        "all": summarize(duration), "before_first_repeat": summarize(baseline["firstRepeat"]),
        "position_comparisons": comparisons,
        "evaluation": "same estimated labels and sample times as existing follower; not accuracy or microphone latency"}
    (REPORT / f"results-mov{movement}-{mode}.json").write_text(json.dumps(result, indent=2)+"\n")
    return {k: v for k, v in result.items() if k != "position_comparisons"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--wall-clock", action="store_true")
    parser.add_argument("--duration", type=float, default=60)
    parser.add_argument("--movement", choices=[2, 6], type=int)
    args = parser.parse_args()
    for movement in [args.movement] if args.movement else (2, 6):
        print(json.dumps(run(movement, wall_clock=args.wall_clock, duration=args.duration), indent=2), flush=True)
