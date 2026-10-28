"""Reproduce the bounded fixture batch; keep each run and evaluate only afterwards."""
from __future__ import annotations

import argparse
import bisect
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time
from typing import Any

import numpy as np

from shadow.coordinator import qvalue

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PROBE = HERE.parent / 'matchmaker-20261023'
DATA = ROOT / 'test-data/real-classical-20261023'


def read(path: Path) -> Any:
    return json.loads(path.read_text())


def save(path: Path, value: Any) -> None:
    with path.open('x') as output:
        output.write(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False)+'\n')


def fingerprint(paths: list[Path]) -> dict[str, str]:
    return {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True, help='全新測試批次目錄')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    watched = sorted((ROOT/'docs/matchmaker-probe-20261023').rglob('*'))
    watched += sorted((ROOT/'docs/real-classical-20261023').rglob('*'))
    watched += [DATA/'scores-bwv1002_mov2.mxl', DATA/'scores-bwv1002_mov6.mxl',
                PROBE/'artifacts/mov2-48k.f32', PROBE/'artifacts/mov6-48k.f32']
    watched = [p for p in watched if p.is_file()]
    before = fingerprint(watched)
    save(args.output/'preservation-before.json', before)
    cases: list[dict[str, Any]] = []
    demo = ['--score', str(HERE/'fixtures/synthetic-demo.musicxml'), '--violin-part', 'Vln',
            '--viola-part', 'Vla', '--synthetic-demo']
    real = ['--score', str(DATA/'scores-bwv1002_mov2.mxl'), '--violin-part', 'P1', '--reference-only']

    def run(name: str, arguments: list[str], expected_code: int = 0) -> Path:
        output = args.output/name
        command = [sys.executable, str(HERE/'run.py'), *arguments, '--output', str(output)]
        t = time.perf_counter()
        completed = subprocess.run(command, text=True, capture_output=True, timeout=150)
        (args.output/f'{name}.stdout.log').write_text(completed.stdout)
        (args.output/f'{name}.stderr.log').write_text(completed.stderr)
        result = read(output/'result.json') if (output/'result.json').exists() else None
        cases.append({'name': name, 'command': command, 'exit_code': completed.returncode,
                      'expected_exit_code': expected_code,
                      'exit_expectation_passed': completed.returncode == expected_code,
                      'elapsed_seconds': time.perf_counter()-t, 'result': result})
        print(json.dumps({'case': name, 'exit_code': completed.returncode,
                          'status': result.get('status') if result else 'missing_result'}, ensure_ascii=False), flush=True)
        return output

    synthetic = run('demo-fast', [*demo, '--duration', '12'])
    run('demo-1x', [*demo, '--duration', '12', '--wall-clock'])
    original = PROBE/'artifacts/mov2-48k.f32'
    fast = run('bach-mov2-fast', [*real, '--pcm', str(original), '--duration', '60'])
    wall = run('bach-mov2-1x', [*real, '--pcm', str(original), '--duration', '60', '--wall-clock'])
    run('bach-mov6-rejected', ['--score', str(DATA/'scores-bwv1002_mov6.mxl'),
         '--violin-part', 'P1', '--reference-only', '--pcm', str(PROBE/'artifacts/mov6-48k.f32'), '--duration', '60'], 2)
    run('overload-1x', [*demo, '--duration', '4', '--wall-clock', '--stall-sequence', '30', '--stall-ms', '250'])
    run('last-packet-gap', [*demo, '--duration', '2', '--drop-sequence', '59'])
    run('child-crash', [*demo, '--duration', '3', '--crash-sequence', '30'], 1)
    run('cancel-1x', [*demo, '--duration', '3', '--wall-clock', '--stop-after', '1.4'])
    run('retry-after-cancel', [*demo, '--duration', '12'])
    invalid = args.output/'invalid-nan.f32'
    invalid.write_bytes(np.full(1600, np.nan, dtype='<f4').tobytes())
    run('invalid-pcm', ['--score', str(HERE/'fixtures/synthetic-demo.musicxml'), '--violin-part', 'Vln',
         '--viola-part', 'Vla', '--pcm', str(invalid), '--duration', '1'], 1)
    # Future replacement is a counterexample input, not a new real recording.
    poison = np.fromfile(original, dtype='<f4').copy()
    cutoff = 30*48000
    poison[cutoff:] = np.random.default_rng(20261023).normal(0, .1, len(poison)-cutoff).astype(np.float32)
    poison_path = args.output/'future-poisoned.f32'
    poison.tofile(poison_path)
    poisoned = run('future-poison', [*real, '--pcm', str(poison_path), '--duration', '60'])
    # Evaluation starts here; no label file was read by any follower child.
    left = [r for r in read(fast/'trace.json') if int(r['source_end_sample']) <= cutoff]
    right = [r for r in read(poisoned/'trace.json') if int(r['source_end_sample']) <= cutoff]
    causal_fields = ['traversal_quarter', 'rms', 'distance', 'decision']
    causal = {'prefix_frames': len(left), 'same_count': len(left) == len(right),
              'identical': all(all(a[k] == b[k] for k in causal_fields) for a, b in zip(left, right)),
              'future_cutoff_seconds': 30, 'fields': causal_fields}
    compiled = read(fast/'compiled.json')
    events = [e for e in compiled['violin_events'] if e['kind'] == 'attack']
    onsets = [qvalue(e['traversal_quarter']) for e in events]
    labels = read(DATA/'follow-mov2.json')
    baseline = next(row for row in read(ROOT/'docs/matchmaker-probe-20261023/baseline.json') if row['movement'] == 2)
    previous = read(ROOT/'docs/matchmaker-probe-20261023/results-mov2-fast.json')
    comparisons: dict[str, Any] = {}
    for name, path, timing in [('fast', fast, 'available_seconds'), ('1x', wall, 'control_processed_seconds')]:
        trace = read(path/'trace.json')
        times = [row[timing] for row in trace]
        rows = []
        for old in baseline['trace']:
            if old['t'] >= 60:
                continue
            truth = next((n for n in labels['notes'] if n['start'] <= old['t'] < n['end']), None)
            index = bisect.bisect_right(times, old['t'])-1
            if truth is None or index < 0:
                continue
            estimate = trace[index]
            event = events[max(0, bisect.bisect_right(onsets, estimate['traversal_quarter'])-1)]
            measure = int(event['measure_label'])
            rows.append({'t': old['t'], 'estimated_reference_measure': truth['measure'],
                         'existing_measure': old['measure'], 'shadow_raw_measure': measure,
                         'raw_absolute_measure_difference': abs(measure-truth['measure']),
                         'control_state': estimate['decision']['state'],
                         'occurrence_id': event['occurrence_id']})
        errors = [row['raw_absolute_measure_difference'] for row in rows]
        comparisons[name] = {'positions': len(rows),
            'mean_absolute_measure_difference': sum(errors)/len(errors) if errors else None,
            'within_one_measure': sum(error <= 1 for error in errors), 'rows': rows}
    synthetic_trace = read(synthetic/'trace.json')
    synthetic_errors = [abs(r['traversal_quarter'] - r['center_seconds']*2) for r in synthetic_trace]
    schedule = read(synthetic/'schedule.json')
    compiled_demo = read(synthetic/'compiled.json')
    expected_notes = sum(len(e['pitches']) for e in compiled_demo['viola_events'] if e['kind'] == 'attack')
    truth_events = {f"{e['event_id']}:pitch:{i}": qvalue(e['traversal_quarter'])/2
                    for e in compiled_demo['viola_events'] if e['kind'] == 'attack'
                    for i, _ in enumerate(e['pitches'])}
    note_errors = [abs(e['on_time'] - truth_events[e['event_id']]) for e in schedule['snapshot']['events']
                   if e['committed_at'] is not None]
    outcomes = {case['name']: case['result'] for case in cases}
    assertions = {
        'all_expected_exits': all(case['exit_expectation_passed'] for case in cases),
        'causal_prefix_equal': causal['same_count'] and causal['identical'] and len(left) > 0,
        'synthetic_all_notes_committed': outcomes['demo-fast']['silent_note_commits'] == expected_notes,
        'synthetic_1x_all_notes_committed': outcomes['demo-1x']['silent_note_commits'] == expected_notes,
        'unsupported_route_rejected': outcomes['bach-mov6-rejected']['code'] == 'unsupported_route',
        'overload_bounded_and_held': bool(outcomes['overload-1x']['queue_drops']) and outcomes['overload-1x']['queue_high_water_items'] <= 3
            and any('hold' == row['state'] for row in read(args.output/'overload-1x/schedule.json')['state_log']),
        'last_packet_gap_held': any('producer_source_gap' in row['reason_codes'] for row in read(args.output/'last-packet-gap/schedule.json')['state_log']),
        'cancel_is_cancelled': outcomes['cancel-1x']['status'] == 'cancelled',
        'retry_fresh_run_completed': outcomes['retry-after-cancel']['status'] == 'completed',
        'crash_and_nan_are_faults': outcomes['child-crash']['status'] == 'fault' and outcomes['invalid-pcm']['status'] == 'fault',
        'all_stopped_ledgers_empty': all(not r.get('active_handles_after_stop') for r in outcomes.values()),
        'all_source_hashes_unchanged': all(r.get('sources_unchanged', True) for r in outcomes.values()),
        'all_code_unchanged_during_runs': all(r.get('code_unchanged_during_run', True) for r in outcomes.values()),
        'historical_reports_and_inputs_unchanged': fingerprint(watched) == before,
    }
    save(args.output/'validation.json', {'assertions': assertions, 'causal': causal,
        'recorded_material': {'unique_recordings_processed': 1, 'seconds': 60,
                              'second_score_rejected_before_audio_processing': True},
        'synthetic': {'seconds': 12, 'frames': len(synthetic_errors), 'expected_viola_notes': expected_notes,
                      'committed_notes': len(note_errors), 'raw_quarter_mae': sum(synthetic_errors)/len(synthetic_errors),
                      'raw_quarter_max_error': max(synthetic_errors),
                      'predicted_onset_mae_seconds': sum(note_errors)/len(note_errors) if note_errors else None,
                      'predicted_onset_max_error_seconds': max(note_errors) if note_errors else None},
        'mov2_diagnostic_comparison': comparisons,
        'previous_probe_same_scope': previous['all'],
        'evaluation_limit': 'Estimated alignment, no manual ground truth. Raw follower output is not trusted accompaniment. Synthetic input uses the same renderer as reference.',
        'cases': cases})
    print(json.dumps({'assertions': assertions, 'passed': sum(assertions.values()), 'total': len(assertions)}, ensure_ascii=False), flush=True)
    if not all(assertions.values()):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
