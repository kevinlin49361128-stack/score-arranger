"""Research: reset/start the unchanged OLTW only after causal first-pitch support.

Retains the two confirming past windows; never shifts source time or reads
performance alignment. Saved pitchy frames are themselves causal PCM windows.
No device, synth, live product defaults, or dependency changes.
"""
from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import asdict
import hashlib
import json
from pathlib import Path
import sys
from typing import Any

HERE = Path(__file__).resolve().parents[1]
PROBE = HERE.parent / 'matchmaker-20261023'
sys.path.insert(0, str(PROBE))
sys.path.insert(0, str(HERE))
import runtime
import numpy as np
from adapter import CausalChroma, FeatureConfig, MatchmakerAdapter, PCMChunk, PCMStream
from shadow.control import Controller, Observation
from shadow.reference import features_from_score
from onset_probe import NoteBoundaryPhase


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    source = PROBE / 'artifacts/mov2-48k.f32'
    compiled = json.loads((HERE / 'artifacts/validation-v2/bach-mov2-fast/compiled.json').read_text())
    pitches = json.loads((HERE / 'artifacts/pitch-bach-mov2-next.json').read_text())
    config = FeatureConfig()
    transform = CausalChroma(config)
    reference, mapping, onsets = features_from_score(compiled, transform)
    follower = MatchmakerAdapter(reference, mapping, onsets, config)
    stream = PCMStream(transform)
    phase = NoteBoundaryPhase(compiled['violin_events'], compiled['quarter_bpm'] / 60)
    controls = {name: Controller(initial_qps=compiled['quarter_bpm'] / 60) for name in ('raw', 'note_boundary')}
    counts: dict[str, Counter[str]] = {name: Counter() for name in controls}
    first_pitch = compiled['violin_events'][0]['pitches'][0]
    pcm = np.memmap(source, mode='r', dtype='<f4')
    pending: list[Any] = []
    armed = False
    start_at = None
    trace = []
    for seq, begin in enumerate(range(0, min(len(pcm), 60 * config.sample_rate), config.hop)):
        end = min(begin + config.hop, len(pcm))
        frames = stream.push(PCMChunk(1, seq, begin, config.sample_rate, pcm[begin:end].copy()))
        for frame in frames:
            pitch = pitches[frame.sequence]
            assert int(pitch['endSample']) == frame.end_sample
            if not armed:
                if (pitch['clarity'] >= .85 and pitch['rms'] >= .001 and pitch['midi'] is not None
                        and abs(pitch['midi'] - first_pitch) <= .5):
                    pending.append(frame)
                else:
                    pending = []
                if len(pending) < 2:
                    continue
                armed = True
                start_at = pending[0].center_seconds
                for control in controls.values():
                    control.prepare(1)
                    control.start(start_at)
                feed = pending
            else:
                feed = [frame]
            for available_frame in feed:
                estimate = follower.push(available_frame)
                q = float(estimate['traversal_quarter'])
                ref_index = min(len(mapping) - 1, max(0, int(np.searchsorted(mapping, q))))
                distance = float(np.mean(np.abs(reference[ref_index] - available_frame.vector)))
                refined = phase.push(available_frame.center_seconds, q, available_frame.rms >= .0001)
                decisions = {}
                for name, value in (('raw', q), ('note_boundary', refined)):
                    decision = controls[name].observe(Observation(1, available_frame.sequence,
                        available_frame.center_seconds, value, rms=available_frame.rms, distance=distance))
                    counts[name][decision.state] += 1
                    decisions[name] = asdict(decision)
                trace.append({**estimate, 'decision_available_seconds': frame.available_seconds,
                              'refined_quarter': refined, 'decisions': decisions})
    summary = {'source_sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
               'source_duration_seconds': 60, 'frames': len(trace), 'armed_source_center': start_at,
               'armed_decision_available': trace[0]['decision_available_seconds'] if trace else None,
               'state_counts': {name: dict(count) for name, count in counts.items()},
               'first_safety_stop': {name: next((r['decision_available_seconds'] for r in trace
                   if r['decisions'][name]['state'] in ('hold', 'reacquiring')), None) for name in controls},
               'note_boundary_failure': phase.failure, 'network_attempts': runtime.network_attempts,
               'read_alignment': False, 'microphone': False, 'actual_output': False,
               'limitation': 'Pitch start only. No ongoing spectral/onset/alternative-path confidence; not a live follower.'}
    (args.output / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
    (args.output / 'trace.json').write_text(json.dumps(trace, indent=2) + '\n')
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    main()
