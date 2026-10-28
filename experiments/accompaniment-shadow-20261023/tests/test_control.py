"""Synthetic observations have exact time/quarter truth; no live-audio claims."""
from __future__ import annotations

from copy import deepcopy
from dataclasses import replace
import math
import unittest
from typing import Any

from shadow.control import ControlDecision, Controller, ControlPolicy, Observation


class ControlTest(unittest.TestCase):
    def setUp(self) -> None:
        self.control = Controller()
        self.control.prepare(1)
        self.control.start(0)
        self.sequence = 0

    def observe(self, time: float, quarter: float | None = None, **kwargs: object) -> ControlDecision:
        self.sequence += 1
        values: dict[str, Any] = {"epoch": 1, "sequence": self.sequence, "audio_time": time,
                                  "quarter": time if quarter is None else quarter,
                                  "rms": 0.1, "distance": 0.1}
        values.update(kwargs)
        return self.control.observe(Observation(**values))

    def acquire(self, end: int = 15) -> ControlDecision:
        decision = None
        for i in range(1, end + 1):
            decision = self.observe(i/30)
        self.assertIsNotNone(decision)
        assert decision is not None
        self.assertEqual(decision.state, "tracking")
        self.assertTrue(decision.allow_schedule)
        return decision

    def test_cannot_start_without_verified_route_or_correct_state(self) -> None:
        with self.assertRaises(ValueError):
            Controller().start(0)
        candidate = Controller()
        with self.assertRaises(ValueError):
            candidate.prepare(1, route_verified=False)
        self.assertEqual(candidate.state, "idle")
        with self.assertRaises(ValueError):
            self.control.start(0)

    def test_acquisition_needs_consecutive_support_and_never_probability(self) -> None:
        first = self.observe(1/30)
        self.assertFalse(first.allow_schedule)
        self.assertEqual(first.state, "countin")
        self.observe(2/30, distance=2)
        for i in (3, 4, 5):
            self.assertFalse(self.observe(i/30).allow_schedule)
        good = self.observe(6/30)
        self.assertEqual(good.state, "tracking")
        self.assertTrue(good.allow_schedule)
        self.assertIsNone(good.confidence_probability)
        self.assertFalse(good.calibrated)

    def test_missing_distance_silence_and_partial_coverage_are_not_support(self) -> None:
        for i, kwargs in enumerate((dict(distance=None), dict(rms=0), dict(coverage=.1)), 1):
            decision = self.observe(i/30, **kwargs)
            self.assertEqual(decision.evidence, "ambiguous")
            self.assertFalse(decision.allow_schedule)
        final = self.observe(.6, distance=None)
        self.assertEqual(final.state, "hold")

    def test_single_position_outlier_does_not_reanchor_and_recovery_needs_evidence(self) -> None:
        before = self.acquire()
        bad = self.observe(16/30, quarter=4)
        self.assertEqual(bad.state, "coast")
        self.assertIn("position_innovation", bad.reason_codes)
        self.assertEqual(bad.tempo.anchor_quarter, before.tempo.anchor_quarter)
        self.assertEqual(bad.tempo.qps, before.tempo.qps)
        for i in (17, 18, 19):
            self.assertEqual(self.observe(i/30).state, "coast")
        self.assertEqual(self.observe(20/30).state, "tracking")
        # The discarded jump must not make subsequent valid positions appear
        # stuck behind a false maximum quarter.
        for i in range(21, 50):
            self.assertEqual(self.observe(i/30).state, "tracking")

    def test_coast_expires_and_good_data_cannot_auto_restart(self) -> None:
        self.acquire()
        self.assertEqual(self.observe(.6, distance=2).state, "coast")
        hold = self.observe(.91, distance=2)
        self.assertEqual(hold.state, "hold")
        self.assertFalse(hold.allow_schedule)
        for i in range(30, 36):
            result = self.observe(i/30)
            self.assertFalse(result.allow_schedule)
        self.assertEqual(result.state, "reacquiring")
        self.assertIn("manual_confirmation_required", result.reason_codes)
        self.assertIn("reacquisition_evidence_ready", result.reason_codes)

    def test_manual_seek_uses_new_epoch_and_fresh_countin(self) -> None:
        self.acquire()
        self.observe(.6, gap=True)
        with self.assertRaises(ValueError):
            self.control.manual_seek(1, 8, 1)
        self.control.manual_seek(2, 8, 1)
        self.assertEqual(self.control.state, "countin")
        for i in range(1, 5):
            result = self.control.observe(Observation(2, i, 1+i/30, 8+i/30,
                                                      distance=.1, rms=.1))
            self.assertEqual(result.allow_schedule, i == 4)

    def test_reacquisition_support_break_resets_count(self) -> None:
        self.acquire()
        self.observe(.6, gap=True)
        self.observe(.7)
        self.observe(.8)
        bad = self.observe(.9, distance=2)
        self.assertEqual(bad.support_count, 0)
        self.assertEqual(bad.state, "hold")
        one = self.observe(1)
        self.assertEqual(one.support_count, 1)
        self.assertFalse(one.allow_schedule)

    def test_reacquisition_discontinuous_positions_do_not_count(self) -> None:
        self.acquire()
        self.observe(.6, gap=True)
        self.observe(.7, quarter=20)
        bad = self.observe(.8, quarter=2)
        self.assertEqual(bad.support_count, 0)
        self.assertEqual(bad.state, "hold")

    def test_gap_stale_and_fermata_immediately_latch_hold(self) -> None:
        for field in ("gap", "stale", "fermata"):
            with self.subTest(field=field):
                control = Controller()
                control.prepare(1)
                control.start(0)
                for i in range(1, 6):
                    control.observe(Observation(1, i, i/30, i/30, rms=.1, distance=.1))
                result = control.observe(Observation(1, 6, .2, .2, rms=.1, distance=.1,
                                                      **{field: True}))
                self.assertEqual(result.state, "hold")
                self.assertFalse(result.allow_schedule)

    def test_out_of_band_hold_is_idempotent_without_inventing_an_observation(self) -> None:
        self.acquire()
        sequence, epoch, time = self.control.sequence, self.control.epoch, self.control._time
        self.control.hold("pcm_gap_without_feature")
        snapshot = deepcopy(self.control.__dict__)
        self.control.hold("pcm_gap_without_feature")
        self.assertEqual(snapshot, self.control.__dict__)
        self.assertEqual(self.control.sequence, sequence)
        self.assertEqual(self.control.epoch, epoch)
        self.assertEqual(self.control._time, time)
        self.assertEqual(self.control.state, "hold")
        for i in range(16, 24):
            result = self.observe(i/30)
            self.assertFalse(result.allow_schedule)
        self.assertEqual(result.state, "reacquiring")
        self.control.hold("missed_attack")
        self.assertEqual(self.control.state, "hold")
        self.assertEqual(self.control._candidates, [])

    def test_out_of_band_hold_rejects_inactive_state_and_bad_reason_atomically(self) -> None:
        controls = [Controller(), Controller(), Controller(), Controller()]
        controls[1].prepare(1)
        controls[2].stop()
        controls[3].fault("child_crash")
        for control in controls:
            snapshot = deepcopy(control.__dict__)
            with self.assertRaises(ValueError):
                control.hold("transport_gap")
            self.assertEqual(snapshot, control.__dict__)
        snapshot = deepcopy(self.control.__dict__)
        for reason in ("", None, 1):
            with self.assertRaises(ValueError):
                self.control.hold(reason)
            self.assertEqual(snapshot, self.control.__dict__)

    def test_constant_tempo_truth_and_phase_are_separate(self) -> None:
        self.acquire()
        errors = []
        for i in range(16, 121):
            time = i/30
            state = self.observe(time).tempo
            errors.append(abs(state.predict(time)-time))
            self.assertAlmostEqual(state.qps, 1)
        self.assertEqual(len(errors), 105)
        self.assertLess(max(errors), 1e-10)

    def test_tempo_ramp_is_bounded_and_tracks_synthetic_truth(self) -> None:
        self.acquire()
        errors = []
        previous = 1.0
        for i in range(16, 121):
            time = i/30
            # Begins at t=.5 with continuous position and speed.
            quarter = time + .15*(time-.5)**2
            result = self.observe(time, quarter=quarter)
            self.assertEqual(result.state, "tracking")
            target_qps = 1+.3*(time-.5)
            errors.append(abs(result.tempo.qps-target_qps))
            self.assertLessEqual(abs(result.tempo.qps-previous), 1/30+1e-9)
            previous = result.tempo.qps
        self.assertEqual(len(errors), 105)
        self.assertLess(sum(errors)/len(errors), .15)

    def test_single_phase_step_does_not_double_tempo(self) -> None:
        before = self.acquire()
        result = self.observe(16/30, quarter=16/30+.1)
        self.assertLessEqual(abs(result.tempo.qps-before.tempo.qps), 1/30+1e-9)
        self.assertLessEqual(abs(result.tempo.anchor_quarter-before.tempo.predict(16/30)), .05+1e-9)
        self.assertAlmostEqual(result.tempo.phase_innovation_quarter, .1)

    def test_subthreshold_but_impossible_forward_jump_does_not_poison_recovery(self) -> None:
        before = self.acquire()
        result = self.observe(16/30, quarter=16/30+.5)
        self.assertEqual(result.state, "coast")
        self.assertIn("position_discontinuity", result.reason_codes)
        self.assertEqual(result.tempo.anchor_quarter, before.tempo.anchor_quarter)
        for i in (17, 18, 19):
            self.assertEqual(self.observe(i/30).state, "coast")
        for i in range(20, 50):
            self.assertEqual(self.observe(i/30).state, "tracking")

    def test_plateau_does_not_set_zero_tempo_then_holds(self) -> None:
        self.acquire()
        final = None
        for i in range(16, 61):
            final = self.observe(i/30, quarter=.5)
            self.assertGreater(final.tempo.qps, 0)
        self.assertFalse(final.allow_schedule)
        self.assertIn(final.state, ("hold", "reacquiring"))

    def test_missing_data_grows_uncertainty_and_expires_without_refresh(self) -> None:
        first = self.acquire()
        second = self.observe(.7, distance=2)
        self.assertGreater(second.tempo.uncertainty_quarter, first.tempo.uncertainty_quarter)
        third = self.observe(.91, distance=2)
        self.assertEqual(third.state, "hold")
        self.assertFalse(third.allow_schedule)

    def test_known_rest_is_bounded_but_gap_is_never_a_rest(self) -> None:
        self.acquire()
        rest = self.observe(.6, rms=0, distance=None, expected_rest=(.5, 1.5))
        self.assertEqual(rest.evidence, "expected_silence")
        self.assertTrue(rest.allow_schedule)
        gap = self.observe(.7, rms=0, distance=None, expected_rest=(.5, 1.5), gap=True)
        self.assertEqual(gap.state, "hold")
        self.assertIn("source_gap_requires_resync", gap.reason_codes)

    def test_known_rest_boundary_uncertainty_holds(self) -> None:
        self.acquire()
        result = self.observe(.6, rms=0, distance=None, expected_rest=(.55, 1.5))
        self.assertEqual(result.state, "hold")
        self.assertIn("rest_boundary_uncertain", result.reason_codes)

    def test_rest_does_not_renew_anchor_indefinitely(self) -> None:
        self.acquire()
        self.observe(.7, rms=0, distance=None, expected_rest=(.5, 8))
        result = self.observe(2.6, rms=0, distance=None, expected_rest=(.5, 8))
        self.assertEqual(result.state, "hold")
        self.assertFalse(result.allow_schedule)

    def test_invalid_input_rejected_without_side_effect(self) -> None:
        self.acquire()
        valid = Observation(1, self.sequence+1, .6, .6, distance=.1, rms=.1)
        invalid = [replace(valid, epoch=0), replace(valid, sequence=self.sequence),
                   replace(valid, sequence=True), replace(valid, audio_time=.4),
                   replace(valid, audio_time=math.nan), replace(valid, quarter=math.inf),
                   replace(valid, distance=-1), replace(valid, rms=math.nan),
                   replace(valid, coverage=1.01), replace(valid, gap=1),
                   replace(valid, expected_rest=(2, 1))]
        for observation in invalid:
            with self.subTest(observation=observation):
                snapshot = deepcopy(self.control.__dict__)
                with self.assertRaises(ValueError):
                    self.control.observe(observation)
                self.assertEqual(self.control.__dict__, snapshot)

    def test_stop_is_idempotent_and_fault_does_not_restart(self) -> None:
        self.acquire()
        self.control.stop()
        self.control.stop()
        self.assertEqual(self.control.state, "stopped")
        with self.assertRaises(ValueError):
            self.observe(.6)
        self.control.fault("child_crash")
        with self.assertRaises(ValueError):
            self.control.start(.7)
        with self.assertRaises(ValueError):
            self.control.observe(Observation(1, 99, .8, .8, distance=.1, rms=.1))

    def test_policy_is_hashable_versioned_and_cannot_enable_live_output(self) -> None:
        policy = ControlPolicy()
        self.assertEqual(policy.digest, ControlPolicy().digest)
        self.assertNotEqual(policy.digest, replace(policy, maximum_distance=.5).digest)
        for kwargs in ({"closed_loop_enabled": True}, {"coast_seconds": 0},
                       {"minimum_qps": math.nan}, {"required_observations": 1}):
            with self.assertRaises(ValueError):
                ControlPolicy(**kwargs)


if __name__ == "__main__":
    unittest.main()
