"""Revisioned scheduling against a simulated audio clock; never produces sound.

The backend records future commitments. ``tick`` advances those commitments at
their specified times, as a fake audio clock would, rather than measuring an OS
or sound-card deadline. A *planned* attack that was never committed before its
lead time expires is rejected, not replayed in a catch-up burst.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
import math
from typing import Any


@dataclass(frozen=True)
class PlannedEvent:
    event_id: str
    occurrence_id: str
    epoch: int
    revision: int
    on_time: float
    off_time: float
    midi: int
    velocity: int = 80
    source_revision: str = "shadow"

    @property
    def key(self) -> tuple[str, int, str, str]:
        return (self.source_revision, self.epoch, self.occurrence_id, self.event_id)


@dataclass(frozen=True)
class ScheduleResult:
    accepted: bool
    reason: str
    hold_required: bool = False
    handle: str | None = None


@dataclass
class _Record:
    event: PlannedEvent
    state: str = "planned"
    handle: str | None = None
    committed_at: float | None = None


@dataclass
class _Voice:
    event: PlannedEvent
    state: str = "committed"


class ShadowSynth:
    """In-memory scheduled voices, per-handle lifetime, and per-epoch mute.

    No audio dependency, output node, MIDI device, callback thread, or I/O is
    created. This proves scheduler invariants, not real synth cancellation.
    """

    shadow_only = True
    supports_handles = True
    supports_epoch_mute = True

    def __init__(self) -> None:
        self.voices: dict[str, _Voice] = {}
        self.muted_epochs: set[int] = set()
        self.log: list[dict[str, Any]] = []
        self._next_handle = 0

    def commit(self, event: PlannedEvent, now: float) -> str:
        if event.epoch in self.muted_epochs:
            raise RuntimeError("epoch_muted")
        self._next_handle += 1
        handle = f"shadow:{event.epoch}:{self._next_handle}"
        self.voices[handle] = _Voice(event)
        self.log.append({"operation": "commit", "at": now, "handle": handle,
                         "epoch": event.epoch, "on_time": event.on_time,
                         "off_time": event.off_time, "midi": event.midi})
        return handle

    def start(self, handle: str, now: float) -> None:
        voice = self.voices[handle]
        if voice.event.epoch in self.muted_epochs or voice.state != "committed":
            raise RuntimeError("voice_cannot_start")
        voice.state = "sounding"
        self.log.append({"operation": "start", "at": now, "handle": handle,
                         "epoch": voice.event.epoch, "midi": voice.event.midi})

    def release(self, handle: str, now: float) -> None:
        voice = self.voices[handle]
        if voice.state == "sounding":
            voice.state = "released"
            self.log.append({"operation": "release", "at": now, "handle": handle,
                             "epoch": voice.event.epoch})

    def mute_epoch(self, epoch: int, now: float) -> None:
        if epoch not in self.muted_epochs:
            self.muted_epochs.add(epoch)
            self.log.append({"operation": "mute_epoch", "at": now, "epoch": epoch})

    def dispose(self, handle: str, now: float) -> None:
        voice = self.voices[handle]
        if voice.state != "disposed":
            voice.state = "disposed"
            self.log.append({"operation": "dispose", "at": now, "handle": handle,
                             "epoch": voice.event.epoch})

    @property
    def active_handles(self) -> list[str]:
        return [handle for handle, voice in self.voices.items()
                if voice.state == "sounding" and voice.event.epoch not in self.muted_epochs]


class ShadowScheduler:
    """Explicit commit fence with fail-closed epoch cleanup.

    ``source_revision`` can be locked by the caller; omitted locking is useful
    for unit fixtures, and keys still always include the supplied revision.
    Only this shadow backend is supported. An actual audio backend must undergo
    separate capability, timing, and cleanup verification.
    """

    def __init__(self, epoch: int = 1, commit_fence: float = .08,
                 min_lead: float = .01, backend: ShadowSynth | None = None,
                 source_revision: str | None = None) -> None:
        if type(epoch) is not int or epoch < 1:
            raise ValueError("epoch_must_be_positive_integer")
        if (not self._finite(commit_fence) or not self._finite(min_lead)
                or min_lead <= 0 or commit_fence < min_lead):
            raise ValueError("invalid_commit_policy")
        if source_revision is not None and (not isinstance(source_revision, str) or not source_revision):
            raise ValueError("empty_source_revision")
        self.backend = backend or ShadowSynth()
        if not (isinstance(self.backend, ShadowSynth) and self.backend.shadow_only
                and self.backend.supports_handles and self.backend.supports_epoch_mute):
            raise ValueError("only_capable_shadow_backend_supported")
        self.epoch = epoch
        self.commit_fence = commit_fence
        self.min_lead = min_lead
        self.source_revision = source_revision
        self.log: list[dict[str, Any]] = []
        self.records: dict[tuple[str, int, str, str], _Record] = {}
        self.blocked = False
        self.cleanup_ack = False
        self.fault_reason: str | None = None
        self._last_now = -math.inf
        self._advancing = False

    @staticmethod
    def _finite(value: object) -> bool:
        return type(value) in (int, float) and math.isfinite(value)

    def _clock(self, now: float) -> None:
        if not self._finite(now) or now < 0 or now < self._last_now:
            raise ValueError("invalid_or_backwards_shadow_clock")
        self._last_now = now

    @staticmethod
    def _validate(event: PlannedEvent) -> None:
        if not all(isinstance(s, str) and s for s in
                   (event.event_id, event.occurrence_id, event.source_revision)):
            raise ValueError("missing_event_identity")
        if (type(event.epoch) is not int or event.epoch < 1
                or type(event.revision) is not int or event.revision < 0
                or type(event.midi) is not int or not 0 <= event.midi <= 127
                or type(event.velocity) is not int or not 1 <= event.velocity <= 127):
            raise ValueError("invalid_event_fields")
        if (not ShadowScheduler._finite(event.on_time)
                or not ShadowScheduler._finite(event.off_time)
                or event.on_time < 0 or event.off_time <= event.on_time):
            raise ValueError("invalid_event_times")

    def _record(self, decision: str, now: float, event: PlannedEvent | None = None,
                **extra: Any) -> None:
        self.log.append({"decision": decision, "at": now,
                         "clock_domain": "shadow_audio_clock", "epoch": self.epoch,
                         **({"event_id": event.event_id, "occurrence_id": event.occurrence_id,
                             "source_revision": event.source_revision,
                             "revision": event.revision} if event else {}), **extra})

    def plan(self, event: PlannedEvent, now: float) -> ScheduleResult:
        self._validate(event)
        if event.epoch != self.epoch:
            return ScheduleResult(False, "stale_or_future_epoch")
        if self.source_revision is not None and event.source_revision != self.source_revision:
            return ScheduleResult(False, "source_revision_mismatch")
        self._clock(now)
        if self.blocked:
            return ScheduleResult(False, "dispatch_blocked", True)
        previous = self.records.get(event.key)
        if previous is not None:
            if event.revision < previous.event.revision:
                return ScheduleResult(False, "stale_revision")
            if event.revision == previous.event.revision:
                if event != previous.event:
                    return ScheduleResult(False, "conflicting_same_revision")
                return ScheduleResult(True, "idempotent", handle=previous.handle)
            if previous.state != "planned":
                return ScheduleResult(False, "event_not_revisable", handle=previous.handle)
            # A stale planned record that has reached its fence must be settled
            # before accepting a reschedule, even if the caller omitted tick.
            if previous.event.on_time <= now + self.commit_fence:
                result = self._commit(previous, now)
                if not result.accepted:
                    return result
                return ScheduleResult(False, "event_not_revisable", handle=previous.handle)
        if event.on_time < now + self.min_lead:
            return self._missed(event, now)
        record = _Record(event)
        self.records[event.key] = record
        self._record("revised" if previous else "planned", now, event)
        if event.on_time <= now + self.commit_fence:
            return self._commit(record, now)
        return ScheduleResult(True, "planned")

    def _missed(self, event: PlannedEvent, now: float) -> ScheduleResult:
        self._record("missed_attack", now, event)
        self.cleanup("missed_attack", now)
        return ScheduleResult(False, "missed_attack", True)

    def _commit(self, record: _Record, now: float) -> ScheduleResult:
        if record.event.on_time < now + self.min_lead:
            return self._missed(record.event, now)
        try:
            record.handle = self.backend.commit(record.event, now)
        except Exception as exc:
            return self.fault(f"commit_failed:{type(exc).__name__}:{exc}", now)
        record.state = "committed"
        record.committed_at = now
        self._record("committed", now, record.event, handle=record.handle)
        return ScheduleResult(True, "committed", handle=record.handle)

    def cancel(self, event_id: str, now: float,
               occurrence_id: str | None = None) -> ScheduleResult:
        self._clock(now)
        matches = [record for record in self.records.values()
                   if record.event.epoch == self.epoch and record.event.event_id == event_id
                   and (occurrence_id is None or record.event.occurrence_id == occurrence_id)]
        if not matches:
            return ScheduleResult(False, "unknown_event")
        if len(matches) != 1:
            return ScheduleResult(False, "ambiguous_event_identity")
        record = matches[0]
        if record.state == "cancelled":
            return ScheduleResult(True, "idempotent")
        if record.state != "planned":
            return ScheduleResult(False, "event_not_cancellable", handle=record.handle)
        if record.event.on_time <= now + self.commit_fence:
            result = self._commit(record, now)
            if not result.accepted:
                return result
            return ScheduleResult(False, "event_not_cancellable", handle=record.handle)
        record.state = "cancelled"
        self._record("cancelled", now, record.event)
        return ScheduleResult(True, "cancelled")

    def tick(self, now: float) -> ScheduleResult:
        self._clock(now)
        if self.blocked:
            return ScheduleResult(False, "dispatch_blocked", True)
        result = self._advance_committed(now)
        if not result.accepted:
            return result
        current = [record for record in self.records.values() if record.event.epoch == self.epoch]
        for record in sorted(current, key=lambda r: r.event.on_time):
            if record.state == "planned" and record.event.on_time <= now + self.commit_fence:
                result = self._commit(record, now)
                if not result.accepted:
                    return result
        return ScheduleResult(True, "advanced")

    def _advance_committed(self, now: float) -> ScheduleResult:
        # Already committed events were scheduled on a fake audio clock. Advance
        # them at their promised time even if this inspection tick is later.
        current = [record for record in self.records.values() if record.event.epoch == self.epoch]
        actions: list[tuple[float, int, _Record]] = []
        for record in current:
            if record.state == "committed" and record.event.on_time <= now:
                actions.append((record.event.on_time, 1, record))
            if record.state in ("committed", "sounding") and record.event.off_time <= now:
                actions.append((record.event.off_time, 0, record))
        self._advancing = True
        try:
            for scheduled_at, action, record in sorted(actions, key=lambda item: (item[0], item[1])):
                assert record.handle is not None
                try:
                    if action == 1:
                        self.backend.start(record.handle, scheduled_at)
                        record.state = "sounding"
                        self._record("sounding", scheduled_at, record.event, handle=record.handle,
                                     inspected_at=now)
                    else:
                        self.backend.release(record.handle, scheduled_at)
                        record.state = "released"
                        self._record("released", scheduled_at, record.event, handle=record.handle,
                                     inspected_at=now)
                except Exception as exc:
                    return self.fault(f"voice_failed:{type(exc).__name__}:{exc}", now)
        finally:
            self._advancing = False
        return ScheduleResult(True, "advanced")

    def fire_start(self, handle: str, epoch: int, now: float) -> ScheduleResult:
        """Explicit callback guard, for fault-injection tests and future adapters.

        Unlike fake-clock advance, an actual callback arriving after its attack
        deadline is rejected. This method is never automatically scheduled.
        """
        if epoch != self.epoch:
            return ScheduleResult(False, "stale_callback")
        self._clock(now)
        if self.blocked:
            self._record("stale_callback_rejected", now, handle=handle, callback_epoch=epoch)
            return ScheduleResult(False, "stale_callback")
        record = next((r for r in self.records.values() if r.handle == handle), None)
        if record is None or record.event.epoch != epoch or record.state != "committed":
            return ScheduleResult(False, "invalid_callback")
        if now < record.event.on_time:
            return ScheduleResult(False, "early_callback")
        if now > record.event.on_time:
            # This explicit callback did not execute its attack. Exclude it
            # from fake-clock advancement during cleanup; other commitments
            # still retain their prior history.
            record.state = "cancelled"
            return self._missed(record.event, now)
        try:
            self.backend.start(handle, now)
        except Exception as exc:
            return self.fault(f"start_failed:{type(exc).__name__}:{exc}", now)
        record.state = "sounding"
        self._record("sounding", now, record.event, handle=handle)
        return ScheduleResult(True, "sounding", handle=handle)

    def cleanup(self, reason: str, now: float) -> ScheduleResult:
        self._clock(now)
        if self.cleanup_ack:
            return ScheduleResult(True, "cleanup_already_acknowledged")
        # Commitments are already in the simulated backend: record anything
        # that happened before this stop, even when callers omitted ticks.
        # Skip recursive advance when cleanup was triggered by a voice fault.
        if not self.blocked and not self._advancing:
            result = self._advance_committed(now)
            if not result.accepted:
                return result
        # Dispatch must be closed before any fallible backend operation.
        self.blocked = True
        self._record("dispatch_blocked", now, reason=reason)
        errors: list[str] = []
        try:
            self.backend.mute_epoch(self.epoch, now)
        except Exception as exc:
            errors.append(f"mute_failed:{type(exc).__name__}:{exc}")
        # A backend can allocate a voice and then throw before returning its
        # handle. Include the backend's epoch ledger so cleanup still disposes
        # these partial commitments before acknowledging the new epoch gate.
        failed_handles: set[str] = set()
        epoch_handles = {handle for handle, voice in self.backend.voices.items()
                         if voice.event.epoch == self.epoch}
        for handle in sorted(epoch_handles):
            try:
                self.backend.dispose(handle, now)
            except Exception as exc:
                errors.append(f"dispose_failed:{handle}:{type(exc).__name__}:{exc}")
                failed_handles.add(handle)
        for record in self.records.values():
            if record.event.epoch != self.epoch:
                continue
            if record.handle in failed_handles:
                record.state = "fault"
                continue
            if record.state not in ("released", "cancelled"):
                record.state = "cancelled"
        self.cleanup_ack = not errors
        if errors:
            self.fault_reason = ";".join(errors)
            self._record("cleanup_failed", now, reason=self.fault_reason)
            return ScheduleResult(False, "cleanup_failed", True)
        self._record("cleanup_acknowledged", now, reason=reason)
        return ScheduleResult(True, "cleanup_acknowledged")

    def fault(self, reason: str, now: float) -> ScheduleResult:
        self._clock(now)
        self.fault_reason = reason
        self._record("fault", now, reason=reason)
        self.cleanup(reason, now)
        return ScheduleResult(False, "fault", True)

    def new_epoch(self, epoch: int, now: float) -> ScheduleResult:
        if type(epoch) is not int or epoch < self.epoch:
            return ScheduleResult(False, "epoch_must_increase")
        self._clock(now)
        if epoch == self.epoch:
            return ScheduleResult(True, "idempotent")
        if not self.cleanup_ack:
            return ScheduleResult(False, "cleanup_ack_required", True)
        self.epoch = epoch
        self.cleanup_ack = False
        self.blocked = False
        self.fault_reason = None
        self._record("new_epoch", now)
        return ScheduleResult(True, "new_epoch")

    def snapshot(self) -> dict[str, Any]:
        return {"shadow_only": True, "clock_domain": "shadow_audio_clock", "epoch": self.epoch,
                "blocked": self.blocked, "cleanup_ack": self.cleanup_ack,
                "fault_reason": self.fault_reason, "active_handles": self.backend.active_handles,
                "muted_epochs": sorted(self.backend.muted_epochs),
                "events": [{**asdict(record.event), "state": record.state, "handle": record.handle,
                            "committed_at": record.committed_at} for record in self.records.values()],
                "log_count": len(self.log), "backend_log_count": len(self.backend.log)}
