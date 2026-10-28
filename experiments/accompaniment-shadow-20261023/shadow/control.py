"""Causal, uncalibrated control rules for the isolated silent prototype.

This module has no audio or MIDI output. ``allow_schedule`` authorizes only a
shadow prediction. Feature support is a rule state, never a probability of
correctly following a performance. The caller owns route/config validation,
clock conversion and the scheduler's old-epoch cleanup acknowledgement.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
import hashlib
import json
import math
from statistics import median
from typing import Literal


State = Literal["idle", "prepared", "countin", "tracking", "coast", "hold",
                "reacquiring", "stopped", "fault"]
Evidence = Literal["supported", "ambiguous", "lost", "expected_silence", "unsupported"]


@dataclass(frozen=True)
class ControlPolicy:
    """Versioned fixture policy; thresholds are not validated for live use."""

    version: str = "shadow-control-v1"
    required_observations: int = 4
    minimum_coverage: float = 0.8
    maximum_distance: float = 0.75
    minimum_rms: float = 0.0001
    maximum_innovation_quarter: float = 0.75
    maximum_step_slack_quarter: float = 0.1
    countin_seconds: float = 0.0
    acquisition_seconds: float = 0.5
    coast_seconds: float = 0.4
    maximum_rest_seconds: float = 2.0
    maximum_plateau_seconds: float = 0.4
    minimum_qps: float = 0.25
    maximum_qps: float = 4.0
    maximum_acceleration: float = 1.0
    tempo_gain: float = 0.25
    phase_gain: float = 0.2
    maximum_phase_step: float = 0.05
    minimum_tempo_span: float = 0.12
    initial_uncertainty_quarter: float = 0.05
    uncertainty_growth_qps: float = 0.25
    maximum_uncertainty_quarter: float = 0.5
    closed_loop_enabled: bool = False

    def __post_init__(self) -> None:
        if (type(self.required_observations) is not int or self.required_observations < 2
                or self.closed_loop_enabled is not False):
            raise ValueError("This policy requires consecutive observations and silent operation")
        for name, value in asdict(self).items():
            if name in ("version", "required_observations", "closed_loop_enabled"):
                continue
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError(f"Non-finite control policy: {name}")
            if value < 0:
                raise ValueError(f"Negative control policy: {name}")
        if (not self.version or not 0 < self.minimum_coverage <= 1
                or not 0 < self.minimum_qps < self.maximum_qps
                or not 0 < self.tempo_gain <= 1 or not 0 < self.phase_gain <= 1
                or not 0 < self.initial_uncertainty_quarter < self.maximum_uncertainty_quarter
                or min(self.coast_seconds, self.acquisition_seconds, self.maximum_rest_seconds,
                       self.maximum_plateau_seconds, self.minimum_tempo_span,
                       self.maximum_acceleration, self.uncertainty_growth_qps) <= 0):
            raise ValueError("Invalid control policy bounds")

    @property
    def digest(self) -> str:
        return hashlib.sha256(json.dumps(asdict(self), sort_keys=True).encode()).hexdigest()


@dataclass(frozen=True)
class Observation:
    epoch: int
    sequence: int
    audio_time: float
    quarter: float | None
    coverage: float = 1.0
    distance: float | None = None
    rms: float = 0.0
    gap: bool = False
    stale: bool = False
    expected_rest: tuple[float, float] | None = None
    fermata: bool = False


@dataclass(frozen=True)
class TempoState:
    anchor_audio_time: float
    anchor_quarter: float
    qps: float
    uncertainty_quarter: float
    valid_until_audio_time: float
    phase_innovation_quarter: float = 0.0

    def predict(self, audio_time: float) -> float:
        if not math.isfinite(audio_time):
            raise ValueError("Prediction requires finite source audio time")
        return self.anchor_quarter + (audio_time - self.anchor_audio_time) * self.qps


@dataclass(frozen=True)
class ControlDecision:
    state: State
    evidence: Evidence
    reason_codes: tuple[str, ...]
    tempo: TempoState | None
    allow_schedule: bool
    epoch: int | None
    sequence: int
    support_count: int
    policy_hash: str
    calibrated: bool = False
    confidence_probability: None = None


def _finite(value: object) -> bool:
    return (not isinstance(value, bool) and isinstance(value, (float, int))
            and math.isfinite(value))


def _clip(value: float, lower: float, upper: float) -> float:
    return max(lower, min(upper, value))


class Controller:
    """Conservative transport state and separate tempo/phase estimates.

    A hold is latched. Observations can demonstrate reacquisition, but only an
    explicit new-epoch manual seek followed by start can resume scheduling.
    start's clock is the same source-audio domain as Observation.audio_time.
    Zero count-in is useful for files; it still requires consecutive evidence
    within a finite acquisition budget. No method calls a device or backend.
    """

    def __init__(self, policy: ControlPolicy = ControlPolicy(), initial_qps: float = 1.0) -> None:
        if not _finite(initial_qps) or not policy.minimum_qps <= initial_qps <= policy.maximum_qps:
            raise ValueError("Initial quarters/second is outside policy")
        self.policy = policy
        self.initial_qps = float(initial_qps)
        self.state: State = "idle"
        self.epoch: int | None = None
        self.sequence = -1
        self._time: float | None = None
        self._start_time: float | None = None
        self._start_quarter = 0.0
        self._tempo: TempoState | None = None
        self._trusted_time: float | None = None
        self._base_uncertainty = policy.initial_uncertainty_quarter
        self._anchors: list[tuple[float, float]] = []
        self._candidates: list[tuple[float, float]] = []
        self._progress_time: float | None = None
        self._progress_quarter: float | None = None
        self._hold_reason: str | None = None

    def prepare(self, epoch: int, start_quarter: float = 0.0, *, route_verified: bool = True) -> None:
        if type(epoch) is not int or epoch < 1 or (self.epoch is not None and epoch <= self.epoch):
            raise ValueError("Prepare requires a fresh positive transport epoch")
        if not _finite(start_quarter) or start_quarter < 0 or route_verified is not True:
            raise ValueError("Prepare requires a verified route and finite traversal quarter")
        self.epoch = epoch
        self._start_quarter = float(start_quarter)
        self.state = "prepared"
        self.sequence = -1
        self._time = self._start_time = self._trusted_time = None
        self._tempo = None
        self._anchors = []
        self._candidates = []
        self._progress_time = self._progress_quarter = None
        self._hold_reason = None
        self._base_uncertainty = self.policy.initial_uncertainty_quarter

    def start(self, audio_time: float) -> None:
        if self.state != "prepared" or not _finite(audio_time) or audio_time < 0:
            raise ValueError("Start requires prepared state and nonnegative source audio time")
        self._start_time = float(audio_time)
        self.state = "countin"

    def manual_seek(self, epoch: int, start_quarter: float, audio_time: float) -> None:
        # Validate everything before prepare mutates any state. The coordinator
        # must acknowledge old-epoch backend cleanup before calling this method.
        if not _finite(audio_time) or audio_time < 0:
            raise ValueError("Seek requires finite source audio time")
        self.prepare(epoch, start_quarter)
        self.start(audio_time)

    def stop(self) -> None:
        self.state = "stopped"
        self._candidates = []

    def hold(self, reason: str) -> None:
        """Latch an out-of-band transport/scheduler interruption immediately.

        A dropped PCM chunk may produce no feature frame. This method therefore
        does not consume a sequence or invent a source timestamp. Repeating the
        same hold is idempotent; only a fresh explicit seek can resume. Backend
        cleanup remains the coordinator's responsibility.
        """
        if not isinstance(reason, str) or not reason:
            raise ValueError("Hold requires a reason")
        if self.state in ("idle", "prepared", "stopped", "fault"):
            raise ValueError("Hold requires an active transport")
        self.state = "hold"
        self._hold_reason = reason
        self._candidates = []

    def fault(self, reason: str) -> None:
        if not isinstance(reason, str) or not reason:
            raise ValueError("Fault requires a reason")
        self.state = "fault"
        self._hold_reason = reason
        self._candidates = []

    def _validate(self, obs: Observation) -> None:
        if (type(obs.epoch) is not int or obs.epoch != self.epoch
                or type(obs.sequence) is not int or obs.sequence <= self.sequence
                or not _finite(obs.audio_time) or obs.audio_time < 0
                or (self._time is not None and obs.audio_time <= self._time)
                or (self._start_time is not None and obs.audio_time < self._start_time)):
            raise ValueError("Stale epoch, sequence or source audio time")
        if (self.state in ("idle", "prepared", "stopped", "fault")
                or not _finite(obs.coverage) or not 0 <= obs.coverage <= 1
                or not _finite(obs.rms) or obs.rms < 0
                or (obs.quarter is not None and (not _finite(obs.quarter) or obs.quarter < 0))
                or (obs.distance is not None and (not _finite(obs.distance) or obs.distance < 0))
                or any(type(flag) is not bool for flag in (obs.gap, obs.stale, obs.fermata))):
            raise ValueError("Inactive transport or malformed observation")
        if obs.expected_rest is not None:
            if (not isinstance(obs.expected_rest, tuple) or len(obs.expected_rest) != 2
                    or not all(_finite(q) for q in obs.expected_rest)
                    or not 0 <= obs.expected_rest[0] < obs.expected_rest[1]):
                raise ValueError("Malformed expected rest interval")

    def _aged_tempo(self, now: float, *, rest: bool = False) -> TempoState | None:
        if self._tempo is None or self._trusted_time is None:
            return None
        elapsed = max(0.0, now - self._trusted_time)
        uncertainty = self._base_uncertainty + self.policy.uncertainty_growth_qps * elapsed
        lifetime = self.policy.maximum_rest_seconds if rest else self.policy.coast_seconds
        remaining_uncertainty = max(0.0, self.policy.maximum_uncertainty_quarter - self._base_uncertainty)
        lifetime = min(lifetime, remaining_uncertainty / self.policy.uncertainty_growth_qps)
        return TempoState(self._tempo.anchor_audio_time, self._tempo.anchor_quarter,
                          self._tempo.qps, uncertainty, self._trusted_time + lifetime,
                          self._tempo.phase_innovation_quarter)

    def _decision(self, evidence: Evidence, reasons: tuple[str, ...], now: float,
                  *, rest: bool = False) -> ControlDecision:
        tempo = self._aged_tempo(now, rest=rest)
        allow = (self.state in ("tracking", "coast") and tempo is not None
                 and now < tempo.valid_until_audio_time
                 and tempo.uncertainty_quarter < self.policy.maximum_uncertainty_quarter)
        return ControlDecision(self.state, evidence, reasons, tempo, allow, self.epoch,
                               self.sequence, len(self._candidates), self.policy.digest)

    def _hold(self, reason: str, now: float) -> ControlDecision:
        self.hold(reason)
        return self._decision("lost", (reason, "manual_confirmation_required"), now)

    def _quality_reasons(self, obs: Observation) -> list[str]:
        reasons: list[str] = []
        if obs.quarter is None:
            reasons.append("missing_position")
        if obs.coverage < self.policy.minimum_coverage:
            reasons.append("insufficient_coverage")
        if obs.distance is None:
            reasons.append("missing_feature_distance")
        elif obs.distance > self.policy.maximum_distance:
            reasons.append("feature_mismatch")
        if obs.rms < self.policy.minimum_rms:
            reasons.append("unvoiced_or_silent")
        return reasons

    def _append_candidate(self, obs: Observation) -> bool:
        assert obs.quarter is not None
        if self._candidates:
            time, quarter = self._candidates[-1]
            delta_q = obs.quarter - quarter
            delta_t = obs.audio_time - time
            # A single backward or impossibly fast jump cannot count as
            # continuous reacquisition evidence, even if chroma matches.
            if (delta_q < -1e-9 or delta_q > self.policy.maximum_qps * delta_t
                    + self.policy.maximum_step_slack_quarter):
                self._candidates = []
                return False
        self._candidates.append((obs.audio_time, obs.quarter))
        self._candidates = self._candidates[-self.policy.required_observations:]
        return True

    def _slope(self, anchors: list[tuple[float, float]], fallback: float) -> float:
        slopes = [(q2-q1)/(t2-t1) for i, (t1, q1) in enumerate(anchors)
                  for t2, q2 in anchors[i+1:]
                  if t2-t1 >= self.policy.minimum_tempo_span and q2 > q1]
        return _clip(float(median(slopes)), self.policy.minimum_qps, self.policy.maximum_qps) if slopes else fallback

    def _accept(self, obs: Observation) -> None:
        assert obs.quarter is not None
        if self._tempo is None:
            self._anchors = list(self._candidates)
            qps = self._slope(self._anchors, self.initial_qps)
            anchor_quarter = obs.quarter
            innovation = 0.0
        else:
            elapsed = obs.audio_time - self._tempo.anchor_audio_time
            projected = self._tempo.predict(obs.audio_time)
            innovation = obs.quarter - projected
            self._anchors.append((obs.audio_time, obs.quarter))
            self._anchors = self._anchors[-16:]
            desired = self._slope(self._anchors, self._tempo.qps)
            adjustment = (desired-self._tempo.qps) * self.policy.tempo_gain
            max_change = self.policy.maximum_acceleration * elapsed
            qps = _clip(self._tempo.qps + _clip(adjustment, -max_change, max_change),
                        self.policy.minimum_qps, self.policy.maximum_qps)
            phase_change = _clip(innovation*self.policy.phase_gain,
                                 -self.policy.maximum_phase_step, self.policy.maximum_phase_step)
            anchor_quarter = projected + phase_change
        self._base_uncertainty = (self.policy.initial_uncertainty_quarter
                                  + min(abs(innovation)*0.2, self.policy.maximum_uncertainty_quarter/2))
        self._trusted_time = obs.audio_time
        self._tempo = TempoState(obs.audio_time, anchor_quarter, qps,
                                 self._base_uncertainty, obs.audio_time + self.policy.coast_seconds,
                                 innovation)
        if self._progress_quarter is None or obs.quarter > self._progress_quarter + 1e-9:
            self._progress_time, self._progress_quarter = obs.audio_time, obs.quarter

    def observe(self, obs: Observation) -> ControlDecision:
        self._validate(obs)  # Every rejection above is free of state changes.
        self.sequence, self._time = obs.sequence, obs.audio_time
        if obs.gap:
            return self._hold("source_gap_requires_resync", obs.audio_time)
        if obs.stale:
            return self._hold("stale_estimate", obs.audio_time)
        if obs.fermata:
            return self._hold("fermata_requires_confirmation", obs.audio_time)

        reasons = self._quality_reasons(obs)
        if self.state in ("hold", "reacquiring"):
            if not reasons and self._append_candidate(obs):
                self.state = "reacquiring"
                reason = "reacquisition_evidence_ready" if len(self._candidates) >= self.policy.required_observations else "collecting_reacquisition_evidence"
                return self._decision("supported", (reason, "manual_confirmation_required"), obs.audio_time)
            self.state = "hold"
            self._candidates = []
            return self._decision("ambiguous", tuple(reasons or ["discontinuous_reacquisition"])
                                  + ("manual_confirmation_required",), obs.audio_time)

        if obs.expected_rest is not None:
            tempo = self._aged_tempo(obs.audio_time, rest=True)
            if tempo is None:
                return self._hold("rest_without_trusted_anchor", obs.audio_time)
            lower, upper = obs.expected_rest
            predicted = tempo.predict(obs.audio_time)
            if (obs.rms >= self.policy.minimum_rms or obs.coverage < self.policy.minimum_coverage):
                return self._hold("unexpected_input_during_rest", obs.audio_time)
            if (obs.audio_time >= tempo.valid_until_audio_time
                    or predicted-tempo.uncertainty_quarter < lower
                    or predicted+tempo.uncertainty_quarter >= upper):
                return self._hold("rest_boundary_uncertain", obs.audio_time)
            self.state = "tracking"
            self._candidates = []
            return self._decision("expected_silence", ("bounded_known_rest",), obs.audio_time, rest=True)

        if self.state != "countin":
            aged = self._aged_tempo(obs.audio_time)
            if aged is None or obs.audio_time >= aged.valid_until_audio_time:
                return self._hold("evidence_expired", obs.audio_time)

        if obs.quarter is not None:
            if self._tempo is not None:
                predicted = self._tempo.predict(obs.audio_time)
            else:
                assert self._start_time is not None
                predicted = self._start_quarter + max(0.0, obs.audio_time-self._start_time-self.policy.countin_seconds)*self.initial_qps
            if abs(obs.quarter-predicted) > self.policy.maximum_innovation_quarter:
                reasons.append("position_innovation")
            if self._anchors:
                previous_time, previous_quarter = self._anchors[-1]
                delta_q = obs.quarter - previous_quarter
                if (delta_q < -1e-9 or delta_q > self.policy.maximum_qps *
                        (obs.audio_time-previous_time) + self.policy.maximum_step_slack_quarter):
                    reasons.append("position_discontinuity")
            # Progress timestamps advance only in _accept. Tentative or
            # rejected candidates must not renew or poison this state.
            if (self._progress_quarter is not None
                    and obs.quarter <= self._progress_quarter + 1e-9
                    and self._progress_time is not None
                    and obs.audio_time-self._progress_time >= self.policy.maximum_plateau_seconds):
                reasons.append("position_plateau")

        if reasons:
            self._candidates = []
            if self.state == "tracking":
                self.state = "coast"
            if self.state == "countin":
                assert self._start_time is not None
                if obs.audio_time >= self._start_time + self.policy.countin_seconds + self.policy.acquisition_seconds:
                    return self._hold("initial_evidence_timeout", obs.audio_time)
            return self._decision("ambiguous", tuple(reasons), obs.audio_time)

        if self.state in ("countin", "coast"):
            if not self._append_candidate(obs):
                return self._decision("ambiguous", ("discontinuous_support",), obs.audio_time)
            assert self._start_time is not None
            if (len(self._candidates) < self.policy.required_observations
                    or obs.audio_time < self._start_time+self.policy.countin_seconds):
                if self.state == "countin" and obs.audio_time >= self._start_time+self.policy.countin_seconds+self.policy.acquisition_seconds:
                    return self._hold("initial_evidence_timeout", obs.audio_time)
                return self._decision("supported", ("collecting_continuous_support",), obs.audio_time)
            self._accept(obs)
            self._candidates = []
            self.state = "tracking"
            return self._decision("supported", ("continuous_support_established",), obs.audio_time)

        self._accept(obs)
        return self._decision("supported", ("shadow_feature_support",), obs.audio_time)
