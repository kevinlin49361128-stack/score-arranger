"""Post-run diagnostics against ESTIMATED dataset labels, never inference input."""
from __future__ import annotations

import bisect
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
from shadow.reference import quarter


def main() -> None:
    before = json.loads((HERE / 'artifacts/validation-v2/bach-mov2-fast/trace.json').read_text())
    after = json.loads((HERE / 'artifacts/start-gate-probe-v1/trace.json').read_text())
    score = json.loads((HERE / 'artifacts/validation-v2/bach-mov2-fast/compiled.json').read_text())
    # First access to these estimated labels is after both passes were saved.
    labels = json.loads((ROOT / 'test-data/real-classical-20261023/follow-mov2.json').read_text())['notes']
    baseline = next(x for x in json.loads((ROOT / 'docs/matchmaker-probe-20261023/baseline.json').read_text()) if x['movement'] == 2)
    events = score['violin_events']
    starts = [quarter(e['traversal_quarter']) for e in events]
    verified = 0
    for label, event in zip(labels, events):
        if label['start'] >= 60:
            break
        if [label['midi']] != event['pitches'] or str(label['measure']) != event['measure_label']:
            raise RuntimeError('unverified_note_correspondence')
        verified += 1
    times_before = [r['available_seconds'] for r in before]
    times_after = [r['decision_available_seconds'] for r in after]
    rows = []
    for original in baseline['trace']:
        t = original['t']
        if t >= 60:
            continue
        target = next((i for i, n in enumerate(labels) if n['start'] <= t < n['end']), None)
        ib, ia = bisect.bisect_right(times_before, t) - 1, bisect.bisect_right(times_after, t) - 1
        if target is None or ib < 0 or ia < 0:
            continue
        values = {'before_raw': before[ib]['traversal_quarter'], 'after_raw': after[ia]['traversal_quarter'],
                  'after_note_boundary': after[ia]['refined_quarter']}
        lower = starts[target]
        upper = lower + quarter(events[target]['duration_quarter'])
        rows.append({'sample_seconds': t, 'estimated_note_index': target,
                     'estimated_quarter_interval': [lower, upper],
                     'candidates': {name: {'quarter': q,
                         'note_index': bisect.bisect_right(starts, q + 1e-7) - 1,
                         'quarter_distance_to_interval': max(lower - q, q - upper, 0)}
                         for name, q in values.items() if q is not None}})
    summary = {'method': 'Same saved baseline sample times; latest causally available frame. Estimated labels, not manual truth or accuracy.',
               'verified_ordered_pitch_and_measure_correspondence': verified, 'sample_points': len(rows),
               'results': {name: {'exact_estimated_note_index_matches': sum(r['candidates'][name]['note_index'] == r['estimated_note_index'] for r in rows),
                   'mean_absolute_note_index_difference': sum(abs(r['candidates'][name]['note_index'] - r['estimated_note_index']) for r in rows) / len(rows),
                   'mean_quarter_distance_to_estimated_interval': sum(r['candidates'][name]['quarter_distance_to_interval'] for r in rows) / len(rows)}
                   for name in ('before_raw', 'after_raw', 'after_note_boundary')}}
    output = HERE / 'artifacts/start-gate-probe-v1/evaluation.json'
    if output.exists():
        raise FileExistsError(output)
    output.write_text(json.dumps({'summary': summary, 'rows': rows}, indent=2) + '\n')
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    main()
