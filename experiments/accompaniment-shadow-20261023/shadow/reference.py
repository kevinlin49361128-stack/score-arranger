"""Known-score-only harmonic reference; never a recorded performance or output synth."""
from __future__ import annotations

from fractions import Fraction
from typing import Any

import numpy as np


def quarter(value: Any) -> float:
    if isinstance(value, dict):
        return float(Fraction(int(value['numerator']), int(value['denominator'])))
    return float(value)


def render(events: list[dict[str, Any]], qps: float, sample_rate: int,
           duration_quarter: float) -> np.ndarray:
    if not np.isfinite(qps) or qps <= 0 or duration_quarter / qps > 1800:
        raise ValueError('invalid_or_excessive_reference_duration')
    pcm = np.zeros(int(np.ceil((duration_quarter / qps + .1) * sample_rate)), dtype=np.float32)
    for event in events:
        if event['kind'] != 'attack':
            continue
        q = quarter(event['traversal_quarter'])
        duration = quarter(event['duration_quarter'])
        start, end = round(q / qps * sample_rate), round((q + duration) / qps * sample_rate)
        if end <= start or start < 0 or end > len(pcm):
            raise ValueError('invalid_reference_event')
        t = np.arange(end - start, dtype=np.float64) / sample_rate
        envelope = np.minimum(1, t / .005) * np.minimum(1, (end - start - np.arange(end-start)) / (sample_rate*.010))
        for midi in event['pitches']:
            hz = 440 * 2 ** ((midi - 69) / 12)
            tone = sum(np.sin(2*np.pi*hz*h*t) / h for h in range(1, 9) if hz*h < sample_rate/2)
            pcm[start:end] += (.12 * tone * envelope).astype(np.float32)
    return pcm


def features_from_score(compiled: dict[str, Any], transform: Any) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    config = transform.config
    qps = compiled['quarter_bpm'] / 60
    pcm = render(compiled['violin_events'], qps, config.sample_rate, quarter(compiled['duration_quarter']))
    features, mapping = [], []
    for end in range(config.window, len(pcm) + 1, config.hop):
        features.append(transform(pcm[end-config.window:end]))
        mapping.append((end-config.window/2) / config.sample_rate * qps)
    onsets = np.unique(np.asarray([quarter(e['traversal_quarter']) for e in compiled['violin_events']
                                  if e['kind'] == 'attack'], dtype=np.float32))
    return np.asarray(features, dtype=np.float32), np.asarray(mapping, dtype=np.float32), onsets
