from __future__ import annotations

import unittest

from shadow.control import ControlDecision, TempoState
from shadow.coordinator import SilentCoordinator


def quarter(n: int) -> dict[str, str]:
    return {'numerator': str(n), 'denominator': '1'}


def score(first: int = 1) -> dict:
    return {'route_verified': True, 'closed_loop_enabled': False, 'source_sha256': 'fixture',
            'viola_events': [{'event_id': 'a', 'occurrence_id': 'a:visit:0', 'pitches': [60, 67],
                              'kind': 'attack', 'traversal_quarter': quarter(first),
                              'duration_quarter': quarter(1)}]}


def decision(*, epoch: int = 1, state: str = 'tracking', allow: bool = True,
             valid: float = 10) -> ControlDecision:
    return ControlDecision(state, 'supported', (), TempoState(0, 0, 1, .05, valid),
                           allow, epoch, 0, 4, 'fixture')


class CoordinatorTests(unittest.TestCase):
    def test_lead_in_chord_commit_and_stop(self) -> None:
        coordinator = SilentCoordinator(score())
        for now in (.5, .75, .85, .93, 1.0, 1.2, 2.0):
            coordinator.update(decision(), now)
        result = coordinator.stop(2.1)
        self.assertEqual(sum(x['operation'] == 'commit' for x in result['backend_log']), 2)
        self.assertEqual(sum(x['operation'] == 'start' for x in result['backend_log']), 2)
        self.assertEqual(result['snapshot']['active_handles'], [])
        self.assertTrue(result['snapshot']['cleanup_ack'])

    def test_simultaneous_start_is_explicitly_unsupported_not_skipped(self) -> None:
        coordinator = SilentCoordinator(score(first=0))
        coordinator.update(decision(), .15)
        self.assertTrue(coordinator.scheduler.blocked)
        self.assertTrue(any(row['decision'] == 'missed_attack' for row in coordinator.scheduler.log))
        self.assertEqual(len(coordinator.scheduler.backend.voices), 0)

    def test_hold_cleans_committed_and_cannot_auto_resume(self) -> None:
        coordinator = SilentCoordinator(score())
        coordinator.update(decision(), .93)
        coordinator.update(decision(state='hold', allow=False), .95)
        coordinator.update(decision(), 1.1)
        self.assertTrue(coordinator.scheduler.blocked)
        self.assertEqual(coordinator.scheduler.backend.active_handles, [])
        self.assertFalse(any(x['operation'] == 'start' for x in coordinator.scheduler.backend.log))

    def test_wrong_epoch_has_no_side_effect_and_expired_tempo_holds(self) -> None:
        coordinator = SilentCoordinator(score())
        with self.assertRaises(ValueError):
            coordinator.update(decision(epoch=2), 900)
        self.assertEqual(coordinator.last_now, 0)
        coordinator.update(decision(valid=.5), .7)
        self.assertTrue(coordinator.scheduler.blocked)
        self.assertEqual(len(coordinator.scheduler.backend.voices), 0)

    def test_countin_and_reference_only_emit_nothing(self) -> None:
        coordinator = SilentCoordinator(score())
        coordinator.update(decision(state='countin', allow=False), .8)
        self.assertEqual(len(coordinator.scheduler.records), 0)
        solo = score()
        solo['viola_events'] = []
        coordinator = SilentCoordinator(solo)
        coordinator.update(decision(), 3)
        self.assertEqual(coordinator.stop(3)['snapshot']['events'], [])

    def test_onset_cannot_exceed_confidence_horizon(self) -> None:
        fixture = score()
        fixture['viola_events'][0]['traversal_quarter'] = {'numerator': '21', 'denominator': '100'}
        coordinator = SilentCoordinator(fixture)
        coordinator.update(decision(state='coast', valid=.2), .15)
        self.assertEqual(len(coordinator.scheduler.backend.voices), 0)
        coordinator.watchdog(.21)
        self.assertTrue(coordinator.scheduler.blocked)

    def test_expiry_and_shrinking_horizon_cleanup_without_new_frame(self) -> None:
        coordinator = SilentCoordinator(score())
        coordinator.update(decision(valid=1.1), .93)
        self.assertEqual(len(coordinator.scheduler.backend.voices), 2)
        coordinator.update(decision(state='coast', valid=.98), .95)
        self.assertTrue(coordinator.scheduler.blocked)
        self.assertEqual(coordinator.scheduler.backend.active_handles, [])


if __name__ == '__main__':
    unittest.main()
