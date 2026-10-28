"""Local silent follower child. Binary stdin, bounded JSON stdout, no devices."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys
import time

HERE = Path(__file__).resolve().parent
PROBE = HERE.parent / 'matchmaker-20261023'
sys.path.insert(0, str(PROBE))
# Reuse the released, tested adapter and its network-denying runtime guard.
import runtime
import numpy as np
from adapter import CausalChroma, FeatureConfig, MatchmakerAdapter, PCMChunk, PCMStream
from shadow.protocol import read_packet
from shadow.reference import features_from_score


def emit(value: dict[str, object]) -> None:
    print(json.dumps(value, allow_nan=False, separators=(',', ':')), flush=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--compiled', type=Path, required=True)
    parser.add_argument('--stall-sequence', type=int, default=-1)
    parser.add_argument('--stall-ms', type=float, default=200)
    parser.add_argument('--crash-sequence', type=int, default=-1)
    args = parser.parse_args()
    score = json.loads(args.compiled.read_text())
    config = FeatureConfig()
    features = CausalChroma(config)
    reference, mapping, onsets = features_from_score(score, features)
    follower = MatchmakerAdapter(reference, mapping, onsets, config)
    stream = PCMStream(features)
    emit({'type': 'ready', 'schema_version': 1, 'feature_hash': config.digest,
          'reference_hash': hashlib.sha256(reference.tobytes() + mapping.tobytes()).hexdigest(),
          'reference_frames': len(reference), 'sample_rate': config.sample_rate, 'hop': config.hop,
          'window': config.window, 'source_sha256': score['source_sha256'],
          'route_hash': score['route_hash'], 'network_attempts': runtime.network_attempts})
    while True:
        packet = read_packet(sys.stdin.buffer)
        if packet is None:
            emit({'type': 'stopped', 'network_attempts': runtime.network_attempts})
            return
        if packet.sequence == args.crash_sequence:
            raise RuntimeError('injected_child_crash')
        before = time.perf_counter()
        if packet.sequence == args.stall_sequence:
            time.sleep(args.stall_ms / 1000)
        pcm = np.frombuffer(packet.pcm, dtype='<f4')
        old_gaps = len(stream.gaps)
        frames = stream.push(PCMChunk(packet.epoch, packet.sequence, packet.first_sample,
                                      packet.sample_rate, pcm))
        feature_done = time.perf_counter()
        estimates = []
        for frame in frames:
            estimate = follower.push(frame)
            q = float(estimate['traversal_quarter'])
            ref_index = min(len(mapping)-1, max(0, int(np.searchsorted(mapping, q))))
            # Local agreement with the SELECTED path, not alternative-path confidence.
            distance = float(np.mean(np.abs(reference[ref_index] - frame.vector)))
            estimates.append({**estimate, 'traversal_quarter': q, 'rms': frame.rms,
                              'distance': distance, 'distance_kind': 'selected_path_mean_abs_chroma',
                              'source_end_sample': str(frame.end_sample)})
        done = time.perf_counter()
        emit({'type': 'result', 'epoch': packet.epoch, 'sequence': packet.sequence,
              'first_sample': str(packet.first_sample), 'end_sample': str(packet.end_sample),
              'estimates': estimates, 'gaps': stream.gaps[old_gaps:],
              'feature_ms': (feature_done-before)*1000, 'follower_ms': (done-feature_done)*1000,
              'child_compute_ms': (done-before)*1000, 'child_clock_domain': 'child_perf_counter_duration_only'})


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        emit({'type': 'fault', 'reason': f'{type(error).__name__}: {error}'})
        raise
