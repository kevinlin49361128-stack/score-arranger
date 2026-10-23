"""Isolated causal PCM/feature contract and released Arzt frame adapter.

No microphone, synth, network, tempo controller, or product integration.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
from typing import Any

import runtime  # Configure local caches and disallow runtime network before third-party imports.
import librosa
import numpy as np
from numpy.typing import NDArray
from matchmaker.dp.oltw_arzt import OnlineTimeWarpingArztFrame


@dataclass(frozen=True)
class FeatureConfig:
    sample_rate: int = 48000
    hop: int = 1600
    window: int = 3200
    tuning: float = 0.0

    @property
    def digest(self) -> str:
        return hashlib.sha256(json.dumps({
            **self.__dict__, "algorithm": "cached-librosa-chroma-stft-power-hann-inf-v1",
            "librosa": librosa.__version__,
        }, sort_keys=True).encode()).hexdigest()


@dataclass(frozen=True)
class PCMChunk:
    epoch: int
    sequence: int
    first_sample: int
    sample_rate: int
    samples: NDArray[np.float32]


@dataclass(frozen=True)
class FeatureFrame:
    epoch: int
    sequence: int
    first_sample: int
    end_sample: int
    sample_rate: int
    config_hash: str
    vector: NDArray[np.float32]
    rms: float

    @property
    def available_seconds(self) -> float:
        return self.end_sample / self.sample_rate

    @property
    def center_seconds(self) -> float:
        return (self.first_sample + self.end_sample) / (2 * self.sample_rate)


class CausalChroma:
    """Same fixed-tuning STFT transform for reference and trailing input windows.

    Caches librosa's filter; tuning=0 is fixed, not estimated from future audio.
    The transform is checked against librosa.chroma_stft(...,center=False).
    """

    def __init__(self, config: FeatureConfig = FeatureConfig()) -> None:
        if (any(type(n) is not int or n <= 0 for n in (config.sample_rate, config.hop, config.window))
                or config.hop > config.window or config.sample_rate % config.hop != 0):
            raise ValueError("Expected positive sample indices and an integral feature frame rate")
        self.config = config
        self.bank = librosa.filters.chroma(sr=config.sample_rate, n_fft=config.window,
                                          tuning=config.tuning, dtype=np.float32)
        # scipy/librosa default fftbins=True Hann.
        self.hann = np.hanning(config.window + 1)[:-1].astype(np.float32)

    def __call__(self, samples: NDArray[np.float32]) -> NDArray[np.float32]:
        if samples.shape != (self.config.window,) or not np.all(np.isfinite(samples)):
            raise ValueError("Expected one finite, full trailing window")
        spectrum = np.fft.rfft(samples * self.hann)
        power = (spectrum.real ** 2 + spectrum.imag ** 2).astype(np.float32)
        chroma = self.bank @ power
        scale = float(np.max(chroma))
        return (chroma / scale if scale > np.finfo(np.float32).tiny else chroma).astype(np.float32)


class PCMStream:
    """Strict source sample index; gap flushes overlap instead of inventing audio."""

    def __init__(self, features: CausalChroma, epoch: int = 1) -> None:
        self.features = features
        self.reset(epoch)

    def reset(self, epoch: int) -> None:
        self.epoch = epoch
        self.sequence = -1
        self.expected_sample = 0
        self.buffer = np.zeros(0, dtype=np.float32)
        self.buffer_first = 0
        self.next_feature = 0
        self.gaps: list[dict[str, int]] = []

    def push(self, chunk: PCMChunk) -> list[FeatureFrame]:
        cfg = self.features.config
        if (any(type(n) is not int for n in (chunk.epoch, chunk.sequence, chunk.first_sample))
                or chunk.sequence < 0):
            raise ValueError("Epoch, sequence, and source sample indices must be integers")
        if chunk.epoch != self.epoch or chunk.sequence <= self.sequence:
            raise ValueError("Stale epoch or duplicate/reordered sequence")
        if chunk.sample_rate != cfg.sample_rate:
            raise ValueError("Sample-rate change requires explicit reset/reconfiguration")
        if chunk.first_sample < self.expected_sample or chunk.first_sample < 0:
            raise ValueError("Overlapping/reordered source sample indices")
        if (chunk.samples.dtype != np.float32 or chunk.samples.ndim != 1 or len(chunk.samples) == 0
                or not np.all(np.isfinite(chunk.samples))):
            raise ValueError("Empty, non-mono, or invalid PCM")
        if chunk.sequence != self.sequence + 1 or chunk.first_sample != self.expected_sample:
            self.gaps.append({"from_sample": self.expected_sample, "to_sample": chunk.first_sample,
                              "sequence": chunk.sequence})
            self.buffer = np.zeros(0, dtype=np.float32)
            self.buffer_first = chunk.first_sample
        self.buffer = np.concatenate((self.buffer, chunk.samples))
        self.expected_sample = chunk.first_sample + len(chunk.samples)
        self.sequence = chunk.sequence
        frames: list[FeatureFrame] = []
        while len(self.buffer) >= cfg.window:
            pcm = self.buffer[:cfg.window]
            end = self.buffer_first + cfg.window
            frames.append(FeatureFrame(self.epoch, self.next_feature, self.buffer_first, end,
                                       cfg.sample_rate, cfg.digest, self.features(pcm),
                                       float(np.sqrt(np.mean(pcm ** 2)))))
            self.next_feature += 1
            self.buffer = self.buffer[cfg.hop:]
            self.buffer_first += cfg.hop
        return frames


class MatchmakerAdapter:
    def __init__(self, reference: NDArray[np.float32], reference_quarters: NDArray[np.float32],
                 score_positions: NDArray[np.float32], config: FeatureConfig = FeatureConfig()) -> None:
        if (reference.ndim != 2 or reference.shape[1] != 12 or len(reference) < 2
                or len(reference) != len(reference_quarters) or not np.all(np.isfinite(reference))
                or not np.all(np.isfinite(reference_quarters)) or np.any(np.diff(reference_quarters) < 0)
                or len(score_positions) == 0 or not np.all(np.isfinite(score_positions))
                or np.any(np.diff(score_positions) <= 0)):
            raise ValueError("Invalid reference features or quarter mapping")
        self.reference = reference
        self.reference_quarters = reference_quarters
        self.score_positions = score_positions
        self.config = config
        self.reset(1)

    def reset(self, epoch: int) -> None:
        # Constructing anew avoids undocumented partial-reset assumptions.
        self.follower = OnlineTimeWarpingArztFrame(
            reference_features=self.reference, score_positions=self.score_positions,
            ref_frame_to_beat=self.reference_quarters,
            frame_rate=self.config.sample_rate // self.config.hop,
            window_size=10, start_window_size=0.1, step_size=3,
            distance_func="Manhattan",
        )
        self.epoch = epoch
        self.sequence = -1
        self.end_sample = -1

    def push(self, frame: FeatureFrame) -> dict[str, Any]:
        if (any(type(n) is not int for n in (frame.epoch, frame.sequence, frame.first_sample, frame.end_sample))
                or frame.first_sample < 0 or frame.end_sample-frame.first_sample != self.config.window
                or frame.epoch != self.epoch or frame.sequence <= self.sequence
                or frame.end_sample <= self.end_sample or frame.end_sample <= frame.first_sample
                or frame.sample_rate != self.config.sample_rate or frame.config_hash != self.config.digest
                or frame.vector.shape != (12,) or not np.all(np.isfinite(frame.vector))):
            raise ValueError("Invalid, stale, or incompatible feature frame")
        self.follower.step(frame.vector)
        quarter = self.follower.get_current_position()
        if not np.isfinite(quarter):
            raise RuntimeError("Follower produced a non-finite position")
        self.sequence = frame.sequence
        self.end_sample = frame.end_sample
        return {"epoch": self.epoch, "sequence": frame.sequence,
                "source_end_sample": frame.end_sample, "available_seconds": frame.available_seconds,
                "center_seconds": frame.center_seconds, "traversal_quarter": quarter,
                "validity": "unvalidated_shadow_estimate",
                "confidence": None}
