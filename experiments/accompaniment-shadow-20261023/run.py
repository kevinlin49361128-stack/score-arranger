"""可重現的本機無聲伴奏原型：MusicXML + 檔案 PCM → 位置/速度/排程記錄。"""
from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import asdict
import hashlib
import json
from pathlib import Path
import queue
import sys
import time
from typing import Any

from shadow.compiler import CompileError, compile_score
from shadow.control import ControlPolicy, Controller, Observation
from shadow.coordinator import SilentCoordinator, qvalue
from shadow.sidecar import Sidecar
from shadow.transport import Packet

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PYTHON = HERE.parent / 'matchmaker-20261023/.venv/bin/python'


def digest(path: Path) -> str:
    hasher = hashlib.sha256()
    with path.open('rb') as handle:
        for chunk in iter(lambda: handle.read(1024*1024), b''):
            hasher.update(chunk)
    return hasher.hexdigest()


def save(path: Path, value: Any) -> None:
    with path.open('x') as output:
        output.write(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + '\n')


def stats(values: list[float]) -> dict[str, float | int | None]:
    values = sorted(values)
    if not values:
        return {'count': 0, 'p50_ms': None, 'p95_ms': None, 'max_ms': None}
    def percentile(p: float) -> float:
        i = (len(values)-1)*p
        low, high = int(i), min(int(i)+1, len(values)-1)
        return values[low] + (values[high]-values[low])*(i-low)
    return {'count': len(values), 'p50_ms': percentile(.5), 'p95_ms': percentile(.95), 'max_ms': values[-1]}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--score', type=Path, required=True, help='已核對的 MusicXML/MXL')
    parser.add_argument('--violin-part', required=True, help='明確的小提琴 part ID')
    parser.add_argument('--viola-part', help='明確的中提琴 part ID')
    parser.add_argument('--reference-only', action='store_true', help='單聲部診斷；沒有伴奏排程')
    parser.add_argument('--pcm', type=Path, help='48kHz 單聲道 little-endian float32；不正規化')
    parser.add_argument('--synthetic-demo', action='store_true', help='由譜產生合成測試輸入，並非真演奏')
    parser.add_argument('--duration', type=float, default=60)
    parser.add_argument('--wall-clock', action='store_true', help='以1倍速提供來源，另程序處理')
    parser.add_argument('--output', type=Path, required=True, help='必須是尚不存在的新結果目錄')
    parser.add_argument('--stall-sequence', type=int, default=-1)
    parser.add_argument('--stall-ms', type=float, default=200)
    parser.add_argument('--crash-sequence', type=int, default=-1)
    parser.add_argument('--drop-sequence', type=int, default=-1)
    parser.add_argument('--stop-after', type=float, help='模擬使用者取消，保留已處理結果')
    args = parser.parse_args()
    if not 0 < args.duration <= 300 or bool(args.pcm) == args.synthetic_demo:
        parser.error('請指定一種音訊來源，時長必須在0到300秒之間。')
    if not 0 <= args.stall_ms <= 1000 or (args.stop_after is not None and args.stop_after <= 0):
        parser.error('無效的故障注入／取消時間。')
    if args.output.exists():
        parser.error('結果目錄已存在；請使用新目錄，保留前次基準。')
    args.output.mkdir(parents=True)
    started = time.perf_counter()
    code_files = sorted(HERE.glob('*.py')) + sorted((HERE/'shadow').glob('*.py'))
    code_hashes = {str(p.relative_to(HERE)): digest(p) for p in code_files}
    try:
        compiled = compile_score(args.score, args.violin_part, args.viola_part,
                                 reference_only=args.reference_only).to_dict()
    except CompileError as error:
        save(args.output / 'result.json', {'status': 'rejected_score', 'code': error.code,
             'message': error.message, 'actual_audio_output': False, 'closed_loop_enabled': False})
        print(f'樂譜已拒絕：{error}', file=sys.stderr)
        return 2
    save(args.output / 'compiled.json', compiled)
    if args.synthetic_demo:
        # Imported only for synthetic fixtures; existing isolated env provides numpy.
        from shadow.reference import render
        pcm = render(compiled['violin_events'], compiled['quarter_bpm']/60, 48000,
                     qvalue(compiled['duration_quarter']))
        args.pcm = args.output / 'synthetic-input.f32'
        with args.pcm.open('xb') as handle:
            handle.write(pcm.astype('<f4').tobytes())
    assert args.pcm is not None
    try:
        source_hash = digest(args.pcm)
        size = args.pcm.stat().st_size
    except OSError as error:
        save(args.output / 'result.json', {'status': 'rejected_audio', 'reason': str(error)})
        return 2
    if size == 0 or size % 4:
        save(args.output / 'result.json', {'status': 'rejected_audio', 'reason': 'invalid_float32_file_size'})
        return 2
    policy = ControlPolicy()
    controller = Controller(policy=policy, initial_qps=compiled['quarter_bpm']/60)
    controller.prepare(1, start_quarter=0)
    controller.start(0)
    coordinator = SilentCoordinator(compiled)
    sidecar: Sidecar | None = None
    results: list[dict[str, Any]] = []
    trace: list[dict[str, Any]] = []
    failure: str | None = None
    cancelled = False
    source_count = min(size//4, round(args.duration*48000))
    source_clock = 0.0
    progress_now = 0.0
    drops: list[dict[str, Any]] = []
    state_counts: Counter[str] = Counter()
    latest_quarter = 0.0

    def consume(rows: list[dict[str, Any]]) -> None:
        nonlocal failure, progress_now, latest_quarter
        for result in rows:
            if result['type'] == 'fault':
                if cancelled:
                    continue  # Intentional teardown may interrupt a pipe read.
                failure = result['reason']
                controller.fault(failure)
                coordinator.fault(failure, progress_now)
                continue
            available = int(result['end_sample']) / 48000
            # Parent-only clocks for pipe/queue metrics; child exposes durations.
            received = result['parent_receive_clock'] - source_clock if args.wall_clock else available
            dispatched = result['parent_dispatch_clock'] - source_clock if args.wall_clock else available
            processed = time.perf_counter()-source_clock if args.wall_clock else available
            result['source_available_seconds'] = available
            result['queue_delay_ms'] = max(0, (dispatched-available)*1000) if args.wall_clock else None
            result['completion_delay_ms'] = max(0, (received-available)*1000) if args.wall_clock else None
            result['result_queue_delay_ms'] = max(0, (processed-received)*1000) if args.wall_clock else None
            results.append(result)
            progress_now = max(progress_now, processed)
            for estimate in result['estimates']:
                center = estimate['center_seconds']
                q = estimate['traversal_quarter']
                rest = next(((qvalue(e['traversal_quarter']), qvalue(e['traversal_quarter']) + qvalue(e['duration_quarter']))
                             for e in compiled['violin_events'] if e['kind'] == 'rest'
                             and qvalue(e['traversal_quarter']) <= q < qvalue(e['traversal_quarter']) + qvalue(e['duration_quarter'])), None)
                fermata = any(e['kind'] == 'fermata' and latest_quarter <= qvalue(e['traversal_quarter']) <= q
                              for e in compiled['violin_events'])
                obs = Observation(1, estimate['sequence'], center, q, distance=estimate['distance'],
                                  rms=estimate['rms'], gap=bool(result['gaps']),
                                  stale=bool(args.wall_clock and processed-available > .1),
                                  expected_rest=rest, fermata=fermata)
                decision = controller.observe(obs)
                latest_quarter = q
                coordinator.update(decision, progress_now)
                if coordinator.scheduler.blocked and decision.allow_schedule:
                    controller.hold('scheduler_requires_manual_resync')
                state_counts[decision.state] += 1
                trace.append({**estimate, 'input_sequence': result['sequence'],
                              'parent_completion_seconds': received, 'control_processed_seconds': processed,
                              'decision': asdict(decision)})
            # A gap may flush overlap without producing a frame; immediately hold.
            if result['gaps'] and not result['estimates']:
                controller.hold('pcm_gap_requires_manual_resync')
                coordinator.scheduler.cleanup('pcm_gap_requires_manual_resync', progress_now)
                coordinator.log.append({'at': progress_now, 'state': 'hold',
                                        'reason_codes': ['pcm_gap_requires_manual_resync']})
            result['control_completion_seconds'] = time.perf_counter()-source_clock if args.wall_clock else available
            result['control_completion_delay_ms'] = max(0, (result['control_completion_seconds']-available)*1000) if args.wall_clock else None

    def pump_until(deadline: float) -> None:
        """Consume completed estimates while waiting for the NEXT source chunk.

        This never reads future PCM. Results wake the wait immediately; an
        expired prediction also wakes the watchdog without needing a frame.
        """
        nonlocal progress_now
        assert sidecar is not None
        while not failure:
            now = time.perf_counter()
            remaining = deadline-now
            if remaining <= 0:
                return
            wait = min(remaining, .02)
            if coordinator.next_deadline is not None:
                wait = min(wait, max(0, source_clock+coordinator.next_deadline-now))
            try:
                consume([sidecar.results.get(timeout=wait)])
            except queue.Empty:
                pass
            progress_now = max(progress_now, time.perf_counter()-source_clock)
            coordinator.watchdog(progress_now)
            if coordinator.scheduler.blocked and controller.state in ('tracking', 'coast', 'countin'):
                controller.hold('scheduler_watchdog_requires_manual_resync')

    try:
        sidecar = Sidecar(PYTHON, HERE/'worker.py', args.output/'compiled.json',
                          args.output/'worker.stderr.log', stall_sequence=args.stall_sequence,
                          stall_ms=args.stall_ms, crash_sequence=args.crash_sequence)
        source_clock = time.perf_counter()
        known_queue_drops = 0
        with args.pcm.open('rb') as source:
            for seq, first in enumerate(range(0, source_count, 1600)):
                count = min(1600, source_count-first)
                available = (first+count)/48000
                if args.stop_after is not None and available > args.stop_after:
                    cancelled = True
                    progress_now = max(progress_now, time.perf_counter()-source_clock if args.wall_clock else available)
                    coordinator.stop(progress_now)
                    break
                if args.wall_clock:
                    pump_until(source_clock + available)
                    if failure:
                        break
                payload = source.read(count*4)
                if args.wall_clock:
                    consume(sidecar.drain())
                    if failure:
                        break
                progress_now = max(progress_now, time.perf_counter()-source_clock if args.wall_clock else available)
                coordinator.watchdog(progress_now)
                if coordinator.scheduler.blocked and controller.state in ('tracking', 'coast', 'countin'):
                    controller.hold('scheduler_watchdog_requires_manual_resync')
                if seq == args.drop_sequence:
                    drops.append({'sequence': seq, 'reason': 'injected_source_gap'})
                    controller.hold('producer_source_gap')
                    coordinator.scheduler.cleanup('producer_source_gap', progress_now)
                    coordinator.log.append({'at': progress_now, 'state': 'hold', 'reason_codes': ['producer_source_gap']})
                    continue
                sidecar.put(Packet(1, seq, first, 48000, count, payload))
                if len(sidecar.inbox.drops) > known_queue_drops:
                    known_queue_drops = len(sidecar.inbox.drops)
                    controller.hold('producer_queue_overload')
                    coordinator.scheduler.cleanup('producer_queue_overload', progress_now)
                    coordinator.log.append({'at': progress_now, 'state': 'hold', 'reason_codes': ['producer_queue_overload']})
                if args.wall_clock:
                    consume(sidecar.drain())
                else:
                    # Fast mode is causal and deliberately waits per chunk;
                    # capacity/IPC pressure is evaluated only in 1x mode.
                    consume([sidecar.results.get(timeout=30)])
                if failure:
                    break
        sidecar.inbox.close(discard=cancelled or failure is not None)
        finish_deadline = time.perf_counter()+5
        while not cancelled and not failure and (not sidecar.done.is_set() or not sidecar.results.empty()):
            if time.perf_counter() >= finish_deadline:
                raise RuntimeError('sidecar_finish_timeout')
            if args.wall_clock:
                pump_until(min(finish_deadline, time.perf_counter()+.02))
            else:
                try:
                    consume([sidecar.results.get(timeout=.02)])
                except queue.Empty:
                    pass
        # Stop at actual decision time before potentially slow process teardown.
        progress_now = max(progress_now, time.perf_counter()-source_clock if args.wall_clock else progress_now)
        coordinator.stop(progress_now)
        sidecar.close(abort=cancelled or failure is not None)
        consume(sidecar.drain())
    except KeyboardInterrupt:
        cancelled = True
        progress_now = max(progress_now, time.perf_counter()-source_clock if source_clock and args.wall_clock else progress_now)
        coordinator.stop(progress_now)
    except Exception as error:
        failure = f'{type(error).__name__}: {error}'
        if sidecar and sidecar.error:
            failure = sidecar.error
        controller.fault(failure)
        coordinator.fault(failure, progress_now)
    finally:
        if sidecar:
            sidecar.close(abort=True)
    controller.stop()
    progress_now = max(progress_now, time.perf_counter()-source_clock if source_clock and args.wall_clock else progress_now)
    schedule = coordinator.stop(progress_now)
    save(args.output / 'trace.json', trace)
    save(args.output / 'transport.json', results)
    save(args.output / 'schedule.json', schedule)
    source_unchanged = digest(args.pcm) == source_hash and digest(args.score) == compiled['source_sha256']
    summary = {
        'schema_version': 1, 'status': 'fault' if failure else ('cancelled' if cancelled else 'completed'),
        'failure': failure, 'mode': '1x_async_local_pipe' if args.wall_clock else 'fast_causal_local_pipe',
        'input_kind': 'synthetic_known_score' if args.synthetic_demo else 'file_pcm',
        'source_pcm': str(args.pcm.resolve()), 'source_pcm_sha256': source_hash,
        'source_score': str(args.score.resolve()), 'source_score_sha256': compiled['source_sha256'],
        'route_hash': compiled['route_hash'], 'sources_unchanged': source_unchanged,
        'duration_requested_seconds': source_count/48000,
        'duration_processed_seconds': max((r['source_available_seconds'] for r in results), default=0),
        'frames': len(trace), 'packets_received': len(results), 'state_counts': dict(state_counts),
        'policy': asdict(policy), 'policy_hash': policy.digest,
        'feature_contract': sidecar.ready if sidecar else None,
        'child_compute': stats([r['child_compute_ms'] for r in results]),
        'pipe_roundtrip': stats([r['pipe_roundtrip_ms'] for r in results]),
        'queue_delay': stats([r['queue_delay_ms'] for r in results if r['queue_delay_ms'] is not None]),
        'completion_delay': stats([r['completion_delay_ms'] for r in results if r['completion_delay_ms'] is not None]),
        'result_queue_delay': stats([r['result_queue_delay_ms'] for r in results if r['result_queue_delay_ms'] is not None]),
        'control_completion_delay': stats([r['control_completion_delay_ms'] for r in results if r['control_completion_delay_ms'] is not None]),
        'deadline_misses': sum(r['control_completion_delay_ms'] > 1000/30 for r in results) if args.wall_clock else None,
        'deadline_denominator': len(results) if args.wall_clock else None,
        'queue_drops': sidecar.inbox.drops if sidecar else [], 'injected_drops': drops,
        'queue_high_water_items': sidecar.inbox.high_water_items if sidecar else None,
        'queue_high_water_samples': sidecar.inbox.high_water_samples if sidecar else None,
        'reference_only': args.reference_only,
        'silent_note_commits': sum(r['operation'] == 'commit' for r in schedule['backend_log']),
        'active_handles_after_stop': schedule['snapshot']['active_handles'],
        'elapsed_including_preparation_seconds': time.perf_counter()-started,
        'code_sha256': code_hashes,
        'code_unchanged_during_run': code_hashes == {str(p.relative_to(HERE)): digest(p) for p in code_files},
        'closed_loop_enabled': False, 'actual_audio_output': False, 'microphone_used': False,
        'evaluation': 'No alignment/truth read; recorded traces are diagnostics, not accuracy. File clock is not microphone latency.',
        'limitations': ['No Electron/AudioWorklet bridge or UI integration',
                        'Uncalibrated selected-path chroma support, no note-level confidence',
                        'Synthetic scheduler clock; no real synth or hardware timing',
                        'No K423 verification; fixed shadow velocity 80'],
    }
    save(args.output / 'result.json', summary)
    print(json.dumps({k: summary[k] for k in ('status', 'frames', 'state_counts', 'silent_note_commits',
          'deadline_misses', 'deadline_denominator', 'sources_unchanged', 'failure')}, ensure_ascii=False))
    return 1 if failure else 0


if __name__ == '__main__':
    raise SystemExit(main())
