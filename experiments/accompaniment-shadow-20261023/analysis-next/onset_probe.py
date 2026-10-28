"""Causal note-boundary ablation of saved, independently causal OLTW traces.

Research only: never a product follower or probability. The old raw path is
preserved; this checks whether its *event transitions*, rather than positions
inside sustained notes, can support phase. Audio/score labels are not read.
"""
from __future__ import annotations

import argparse
import bisect
from collections import Counter
from dataclasses import asdict
import hashlib
import json
from pathlib import Path
from statistics import median
import sys
from typing import Any

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
from shadow.control import Controller, Observation
from shadow.coordinator import SilentCoordinator
from shadow.reference import quarter


class NoteBoundaryPhase:
    """Bounded interpolation between causal raw-path event transitions.

    Requires the known first event and no skipped events. It does NOT certify
    that a raw path change is a genuine acoustic onset. A successful synthetic
    result is thus an ablation, not evidence that this is a safe live follower.
    """

    def __init__(self, events: list[dict[str, Any]], qps: float) -> None:
        self.events = [e for e in events if e['kind'] == 'attack']
        self.starts = [quarter(e['traversal_quarter']) for e in self.events]
        self.index = -1
        self.qps = qps
        self.anchor_time = 0.0
        self.anchor_quarter = 0.0
        self.anchors: list[tuple[float, float]] = []
        self.failure: str | None = None
        self.last_time = -1.0

    def push(self, at: float, raw_quarter: float, audible: bool) -> float | None:
        if at <= self.last_time:
            raise ValueError('nonmonotone_source_time')
        self.last_time = at
        if self.failure or not audible:
            return None
        index = max(0, bisect.bisect_right(self.starts, raw_quarter + 1e-7) - 1)
        if index > self.index + 1 or index < self.index:
            self.failure = 'raw_path_skipped_or_reversed_event'
            return None
        if index != self.index:
            self.index = index
            self.anchor_time, self.anchor_quarter = at, self.starts[index]
            self.anchors.append((at, self.anchor_quarter))
            self.anchors = self.anchors[-6:]
            slopes = [(q2 - q1) / (t2 - t1)
                      for i, (t1, q1) in enumerate(self.anchors)
                      for t2, q2 in self.anchors[i + 1:]
                      if t2 - t1 >= .12]
            if slopes:
                self.qps = max(.25, min(4.0, median(slopes)))
        # Never interpolate through an unobserved next attack. A stuck raw
        # path still reaches the existing controller's bounded plateau hold.
        event_end = self.starts[index] + quarter(self.events[index]['duration_quarter'])
        return min(event_end - 1e-6,
                   self.anchor_quarter + max(0, at - self.anchor_time) * self.qps)


def run(case: str) -> dict[str, Any]:
    path = HERE / 'artifacts/validation-v2' / case
    compiled = json.loads((path / 'compiled.json').read_text())
    trace = json.loads((path / 'trace.json').read_text())
    follower = NoteBoundaryPhase(compiled['violin_events'], compiled['quarter_bpm'] / 60)
    controller = Controller(initial_qps=compiled['quarter_bpm'] / 60)
    controller.prepare(1)
    controller.start(0)
    coordinator = SilentCoordinator(compiled)
    refined: list[dict[str, Any]] = []
    counts: Counter[str] = Counter()
    for row in trace:
        at = row['center_seconds']
        q = follower.push(at, row['traversal_quarter'], row['rms'] >= .0001)
        decision = controller.observe(Observation(
            1, row['sequence'], at, q, distance=row['distance'], rms=row['rms']))
        coordinator.update(decision, row['available_seconds'])
        if coordinator.scheduler.blocked and decision.allow_schedule:
            controller.hold('scheduler_requires_manual_resync')
        counts[decision.state] += 1
        refined.append({'center_seconds': at, 'available_seconds': row['available_seconds'],
                        'raw_quarter': row['traversal_quarter'], 'quarter': q,
                        'decision': asdict(decision)})
    schedule = coordinator.stop(trace[-1]['available_seconds'])
    result: dict[str, Any] = {
        'case': case, 'frames': len(trace), 'state_counts': dict(counts),
        'failure': follower.failure,
        'input_sha256': hashlib.sha256((path / 'trace.json').read_bytes()).hexdigest(),
        'first_safety_stop': next((r['available_seconds'] for r in refined
                                   if r['decision']['state'] in ('hold', 'reacquiring')), None),
        'causal_method': 'one saved causal raw frame at a time, no timing labels',
        'limitation': 'Raw path transitions have no independent acoustic-onset verification; diagnostic only.',
        'silent_commits': sum(r['operation'] == 'commit' for r in schedule['backend_log']),
        'active_handles_after_stop': schedule['snapshot']['active_handles'],
    }
    if case.startswith('demo'):
        values = [r for r in refined if r['quarter'] is not None]
        qps = compiled['quarter_bpm'] / 60
        result['raw_quarter_mae'] = sum(abs(r['raw_quarter'] - r['center_seconds'] * qps) for r in values) / len(values)
        result['refined_quarter_mae'] = sum(abs(r['quarter'] - r['center_seconds'] * qps) for r in values) / len(values)
        result['exact_synthetic_truth_frames'] = len(values)
        # Identical coordinator/commit-fence metric to the saved baseline.
        commits = [r for r in schedule['backend_log'] if r['operation'] == 'commit']
        expected = [quarter(e['traversal_quarter']) / qps for e in compiled['viola_events']
                    if e['kind'] == 'attack' for _ in e['pitches']]
        errors = [abs(r['on_time'] - at) for r, at in zip(commits, expected)]
        result['prediction_abs_error_seconds'] = {'count': len(errors), 'mean': sum(errors)/len(errors) if errors else None,
                                                   'max': max(errors) if errors else None}
    return {'summary': result, 'trace': refined, 'schedule': schedule}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    summaries = []
    for case in ('demo-fast', 'bach-mov2-fast'):
        result = run(case)
        (args.output / f'{case}.json').write_text(json.dumps(result, indent=2) + '\n')
        summaries.append(result['summary'])
    (args.output / 'summary.json').write_text(json.dumps(summaries, indent=2) + '\n')
    print(json.dumps(summaries, indent=2))


if __name__ == '__main__':
    main()
