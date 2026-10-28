"""Translate trusted quarter predictions into silent, revisioned commitments."""
from __future__ import annotations

from dataclasses import asdict
from fractions import Fraction
from typing import Any

from .control import ControlDecision
from .scheduler import PlannedEvent, ShadowScheduler


def qvalue(value: Any) -> float:
    return float(Fraction(int(value['numerator']), int(value['denominator'])))


class SilentCoordinator:
    def __init__(self, compiled: dict[str, Any], *, epoch: int = 1, horizon: float = .3) -> None:
        if not compiled['route_verified'] or compiled.get('closed_loop_enabled') is not False:
            raise ValueError('unverified_or_non_shadow_score')
        self.compiled = compiled
        self.epoch = epoch
        self.horizon = horizon
        self.scheduler = ShadowScheduler(epoch=epoch, source_revision=compiled['source_sha256'])
        self.events = [event for event in compiled['viola_events'] if event['kind'] == 'attack']
        self.log: list[dict[str, Any]] = []
        self.last_now = 0.0
        self._last_state: str | None = None
        self._valid_until: float | None = None

    @property
    def next_deadline(self) -> float | None:
        return None if self.scheduler.blocked else self._valid_until

    def watchdog(self, now: float) -> None:
        """Observe expiry even if no new feature arrives; never backdate cleanup."""
        self.last_now = max(self.last_now, now)
        if (self._valid_until is not None and now >= self._valid_until
                and not self.scheduler.blocked):
            self.scheduler.cleanup('confidence_expired_without_new_frame', now)
            self.log.append({'at': now, 'state': 'hold',
                             'reason_codes': ['confidence_expired_without_new_frame'],
                             'expired_at': self._valid_until})

    def update(self, decision: ControlDecision, now: float) -> None:
        if decision.epoch != self.epoch:
            raise ValueError('stale_control_epoch')
        self.last_now = max(self.last_now, now)
        if decision.state != self._last_state:
            self.log.append({'at': now, 'state': decision.state,
                             'reason_codes': list(decision.reason_codes)})
            self._last_state = decision.state
        if decision.state in ('hold', 'reacquiring', 'stopped', 'fault'):
            self.scheduler.cleanup(decision.state, now)
            return
        if not decision.allow_schedule or decision.tempo is None or self.scheduler.blocked:
            return
        tempo = decision.tempo
        if now > tempo.valid_until_audio_time:
            self.scheduler.cleanup('tempo_expired_before_receive', now)
            return
        self._valid_until = tempo.valid_until_audio_time
        if any(record.state in ('planned', 'committed') and record.event.on_time > self._valid_until
               for record in self.scheduler.records.values()):
            self.scheduler.cleanup('confidence_horizon_shrank', now)
            return
        ticked = self.scheduler.tick(now)
        if ticked.hold_required:
            return
        for event in self.events:
            q = qvalue(event['traversal_quarter'])
            duration = qvalue(event['duration_quarter'])
            on = tempo.anchor_audio_time + (q-tempo.anchor_quarter) / tempo.qps
            off = on + duration / tempo.qps
            if on > min(now + self.horizon, self._valid_until):
                continue
            for index, midi in enumerate(event['pitches']):
                event_id = f"{event['event_id']}:pitch:{index}"
                key = (self.compiled['source_sha256'], self.epoch, event['occurrence_id'], event_id)
                previous = self.scheduler.records.get(key)
                if previous and previous.state != 'planned':
                    continue
                revision = previous.event.revision + 1 if previous else 1
                planned = PlannedEvent(event_id, event['occurrence_id'], self.epoch, revision,
                                       max(0.0, on), max(.000001, off), midi, 80,
                                       self.compiled['source_sha256'])
                result = self.scheduler.plan(planned, now)
                if result.hold_required:
                    self.log.append({'at': now, 'state': 'hold', 'reason_codes': [result.reason]})
                    return

    def fault(self, reason: str, now: float) -> None:
        self.last_now = max(self.last_now, now)
        self.scheduler.fault(reason, self.last_now)
        self.log.append({'at': self.last_now, 'state': 'fault', 'reason_codes': [reason]})

    def stop(self, now: float) -> dict[str, Any]:
        self.last_now = max(self.last_now, now)
        result = self.scheduler.cleanup('file_replay_stop', self.last_now)
        return {'cleanup': asdict(result), 'snapshot': self.scheduler.snapshot(),
                'state_log': self.log, 'scheduler_log': self.scheduler.log,
                'backend_log': self.scheduler.backend.log,
                'actual_audio_output': False, 'velocity_policy': 'fixed_80_shadow_only; score dynamics not yet compiled'}
