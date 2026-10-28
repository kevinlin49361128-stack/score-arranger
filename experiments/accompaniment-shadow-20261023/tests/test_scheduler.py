from __future__ import annotations

from dataclasses import replace
import json
import unittest

from shadow.scheduler import PlannedEvent, ShadowScheduler, ShadowSynth


def event(event_id: str = "n1", on: float = 1., off: float = 2., **kwargs: object) -> PlannedEvent:
    defaults: dict[str, object] = dict(event_id=event_id, occurrence_id="visit1", epoch=1,
                                      revision=0, on_time=on, off_time=off, midi=69)
    defaults.update(kwargs)
    return PlannedEvent(**defaults)  # type: ignore[arg-type]


class SchedulerTests(unittest.TestCase):
    def test_S01_revision_identity_and_cancel(self) -> None:
        scheduler = ShadowScheduler()
        original = event()
        self.assertEqual(scheduler.plan(original, 0).reason, "planned")
        self.assertEqual(scheduler.plan(original, .1).reason, "idempotent")
        self.assertEqual(scheduler.plan(replace(original, off_time=3), .2).reason,
                         "conflicting_same_revision")
        revised = replace(original, revision=1, on_time=1.2, off_time=2.2)
        self.assertTrue(scheduler.plan(revised, .3).accepted)
        self.assertEqual(scheduler.plan(original, .4).reason, "stale_revision")
        self.assertTrue(scheduler.cancel("n1", .5).accepted)
        self.assertTrue(scheduler.cancel("n1", .6).accepted)
        self.assertEqual(scheduler.plan(replace(revised, revision=2), .7).reason,
                         "event_not_revisable")
        scheduler.tick(3)
        self.assertEqual(scheduler.backend.log, [])

    def test_S01_commit_fence_and_source_revision(self) -> None:
        scheduler = ShadowScheduler(source_revision="score-A")
        note = event(source_revision="score-A")
        self.assertEqual(scheduler.plan(event(), 0).reason, "source_revision_mismatch")
        scheduler.plan(note, 0)
        scheduler.tick(.93)
        self.assertEqual(scheduler.snapshot()["events"][0]["state"], "committed")
        self.assertEqual(scheduler.cancel("n1", .94).reason, "event_not_cancellable")
        self.assertEqual(scheduler.plan(replace(note, revision=1, on_time=1.3), .95).reason,
                         "event_not_revisable")
        scheduler.tick(1)
        self.assertEqual(len(scheduler.backend.active_handles), 1)

    def test_S01_omitted_tick_cannot_revise_inside_fence(self) -> None:
        scheduler = ShadowScheduler()
        note = event()
        scheduler.plan(note, 0)
        result = scheduler.plan(replace(note, revision=1, on_time=2, off_time=3), .95)
        self.assertEqual(result.reason, "event_not_revisable")
        self.assertEqual(scheduler.snapshot()["events"][0]["on_time"], 1)

    def test_S01_missed_attacks_hold_no_catchup(self) -> None:
        for mode in ("direct", "unticked"):
            with self.subTest(mode=mode):
                scheduler = ShadowScheduler()
                if mode == "direct":
                    result = scheduler.plan(event(), 1.1)
                else:
                    scheduler.plan(event(), 0)
                    result = scheduler.tick(1.1)
                self.assertTrue(result.hold_required)
                self.assertTrue(scheduler.blocked)
                self.assertEqual(scheduler.backend.active_handles, [])
                self.assertFalse(any(row["operation"] == "start" for row in scheduler.backend.log))

    def test_S01_already_committed_future_advances_on_fake_clock(self) -> None:
        scheduler = ShadowScheduler()
        scheduler.plan(event(), .95)
        scheduler.tick(3)
        lifecycle = [(row["operation"], row["at"]) for row in scheduler.backend.log]
        self.assertEqual(lifecycle, [("commit", .95), ("start", 1), ("release", 2)])
        self.assertEqual(scheduler.backend.active_handles, [])

    def test_S01_missed_uncommitted_note_preserves_earlier_commit_history(self) -> None:
        scheduler = ShadowScheduler()
        first = scheduler.plan(event("committed", 1, 3), .95)
        scheduler.plan(event("missed", 2, 2.5), .95)
        self.assertTrue(scheduler.tick(2.1).hold_required)
        starts = [row for row in scheduler.backend.log if row["operation"] == "start"]
        self.assertEqual([(row["handle"], row["at"]) for row in starts], [(first.handle, 1)])
        self.assertEqual(scheduler.backend.active_handles, [])

    def test_S02_cleanup_without_intermediate_tick_preserves_prior_start(self) -> None:
        scheduler = ShadowScheduler()
        scheduler.plan(event(), .95)
        self.assertTrue(scheduler.cleanup("stop", 1.1).accepted)
        operations = [row["operation"] for row in scheduler.backend.log]
        self.assertEqual(operations, ["commit", "start", "mute_epoch", "dispose"])

    def test_rejected_epoch_or_revision_source_cannot_poison_clock(self) -> None:
        scheduler = ShadowScheduler(source_revision="source")
        self.assertFalse(scheduler.plan(event(epoch=9, source_revision="source"), 100).accepted)
        self.assertFalse(scheduler.plan(event(source_revision="other"), 100).accepted)
        self.assertFalse(scheduler.fire_start("old", 0, 100).accepted)
        self.assertFalse(scheduler.new_epoch(0, 100).accepted)
        self.assertTrue(scheduler.tick(1).accepted)

    def test_S01_ambiguous_occurrence_cancel_is_rejected(self) -> None:
        scheduler = ShadowScheduler()
        scheduler.plan(event(occurrence_id="visit1"), 0)
        scheduler.plan(event(on=3, off=4, occurrence_id="visit2"), 0)
        self.assertEqual(scheduler.cancel("n1", .1).reason, "ambiguous_event_identity")
        self.assertTrue(scheduler.cancel("n1", .1, occurrence_id="visit2").accepted)

    def test_S02_stop_is_idempotent_mutes_before_dispose(self) -> None:
        scheduler = ShadowScheduler()
        scheduler.plan(event(), .95)
        scheduler.tick(1)
        self.assertTrue(scheduler.cleanup("stop", 1.1).accepted)
        first_log = list(scheduler.backend.log)
        self.assertTrue(scheduler.cleanup("stop", 1.1).accepted)
        self.assertEqual(scheduler.backend.log, first_log)
        self.assertEqual([row["operation"] for row in first_log][-2:], ["mute_epoch", "dispose"])
        self.assertEqual(scheduler.backend.active_handles, [])
        self.assertFalse(scheduler.plan(event("n2", 3, 4), 1.2).accepted)

    def test_S02_seek_waits_for_cleanup_and_rejects_old_callbacks(self) -> None:
        scheduler = ShadowScheduler()
        result = scheduler.plan(event(), .95)
        assert result.handle is not None
        self.assertEqual(scheduler.new_epoch(2, .96).reason, "cleanup_ack_required")
        scheduler.cleanup("seek", .97)
        self.assertTrue(scheduler.new_epoch(2, .98).accepted)
        self.assertEqual(scheduler.new_epoch(2, .98).reason, "idempotent")
        self.assertEqual(scheduler.fire_start(result.handle, 1, 1).reason, "stale_callback")
        self.assertFalse(any(row["operation"] == "start" for row in scheduler.backend.log))
        self.assertEqual(scheduler.plan(event("old", 2, 3), 1).reason, "stale_or_future_epoch")
        self.assertTrue(scheduler.plan(event("new", 2, 3, epoch=2), 1).accepted)
        scheduler.cleanup("seek_again", 1.1)
        self.assertTrue(scheduler.new_epoch(3, 1.2).accepted)
        self.assertEqual(scheduler.backend.active_handles, [])

    def test_S02_noteoff_failure_faults_and_mutes(self) -> None:
        class FailingRelease(ShadowSynth):
            def release(self, handle: str, now: float) -> None:
                raise RuntimeError("injected_noteoff_failure")

        scheduler = ShadowScheduler(backend=FailingRelease())
        scheduler.plan(event(), .95)
        scheduler.tick(1)
        result = scheduler.tick(2)
        self.assertTrue(result.hold_required)
        self.assertTrue(scheduler.blocked)
        self.assertIn("injected_noteoff_failure", scheduler.fault_reason or "")
        self.assertEqual(scheduler.backend.active_handles, [])
        self.assertTrue(scheduler.cleanup_ack)
        self.assertTrue(scheduler.cleanup("retry", 2.1).accepted)

    def test_S02_failed_cleanup_blocks_new_epoch_until_retry(self) -> None:
        class FailOnce(ShadowSynth):
            failures = 1

            def dispose(self, handle: str, now: float) -> None:
                if self.failures:
                    self.failures -= 1
                    raise RuntimeError("injected_dispose_failure")
                super().dispose(handle, now)

        scheduler = ShadowScheduler(backend=FailOnce())
        scheduler.plan(event(), .95)
        scheduler.tick(1)
        self.assertFalse(scheduler.cleanup("seek", 1.1).accepted)
        self.assertTrue(scheduler.blocked)
        self.assertEqual(scheduler.backend.active_handles, [])
        self.assertFalse(scheduler.new_epoch(2, 1.2).accepted)
        self.assertTrue(scheduler.cleanup("retry", 1.3).accepted)
        self.assertTrue(scheduler.new_epoch(2, 1.4).accepted)

    def test_S02_crash_and_late_callback_do_not_restart(self) -> None:
        scheduler = ShadowScheduler()
        committed = scheduler.plan(event(), .95)
        assert committed.handle is not None
        scheduler.fault("child_crash", .96)
        self.assertEqual(scheduler.fire_start(committed.handle, 1, 1).reason, "stale_callback")
        self.assertTrue(scheduler.blocked)
        self.assertEqual(scheduler.fault_reason, "child_crash")
        self.assertEqual(scheduler.backend.active_handles, [])

    def test_S02_callback_missed_deadline_holds(self) -> None:
        scheduler = ShadowScheduler()
        committed = scheduler.plan(event(), .95)
        assert committed.handle is not None
        result = scheduler.fire_start(committed.handle, 1, 1.01)
        self.assertTrue(result.hold_required)
        self.assertEqual(scheduler.backend.active_handles, [])
        self.assertFalse(any(row["operation"] == "start" for row in scheduler.backend.log))

    def test_S02_partial_commit_failure_disposes_orphan_handle(self) -> None:
        class PartialCommit(ShadowSynth):
            def commit(self, event: PlannedEvent, now: float) -> str:
                super().commit(event, now)
                raise RuntimeError("injected_after_allocation")

        scheduler = ShadowScheduler(backend=PartialCommit())
        result = scheduler.plan(event(), .95)
        self.assertTrue(result.hold_required)
        self.assertTrue(scheduler.cleanup_ack)
        self.assertTrue(all(voice.state == "disposed" for voice in scheduler.backend.voices.values()))
        self.assertEqual(scheduler.backend.active_handles, [])

    def test_S02_mute_failure_requires_retry_even_after_disposal(self) -> None:
        class FailMuteOnce(ShadowSynth):
            failures = 1

            def mute_epoch(self, epoch: int, now: float) -> None:
                if self.failures:
                    self.failures -= 1
                    raise RuntimeError("injected_mute_failure")
                super().mute_epoch(epoch, now)

        scheduler = ShadowScheduler(backend=FailMuteOnce())
        scheduler.plan(event(), .95)
        self.assertFalse(scheduler.cleanup("stop", .96).accepted)
        self.assertFalse(scheduler.new_epoch(2, .97).accepted)
        self.assertTrue(scheduler.cleanup("retry", .98).accepted)
        self.assertTrue(scheduler.new_epoch(2, .99).accepted)

    def test_S03_same_pitch_voices_release_independently(self) -> None:
        scheduler = ShadowScheduler()
        first = scheduler.plan(event("tie-chain", 1, 2), .95)
        second = scheduler.plan(event("overlap", 1.02, 3), .95)
        self.assertNotEqual(first.handle, second.handle)
        scheduler.tick(1.1)
        self.assertEqual(len(scheduler.backend.active_handles), 2)
        scheduler.tick(2.1)
        self.assertEqual(scheduler.backend.active_handles, [second.handle])
        scheduler.tick(3)
        self.assertEqual(scheduler.backend.active_handles, [])
        starts = [row for row in scheduler.backend.log if row["operation"] == "start"]
        self.assertEqual(len(starts), 2)
        self.assertEqual(sum(row["handle"] == first.handle for row in starts), 1)

    def test_invalid_values_clocks_and_backend_capabilities(self) -> None:
        scheduler = ShadowScheduler()
        for bad in (event(midi=128), event(on=float("nan")), event(off=.5), event(epoch=True)):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                scheduler.plan(bad, 0)
        self.assertEqual(scheduler.snapshot()["events"], [])
        scheduler.tick(1)
        with self.assertRaises(ValueError):
            scheduler.tick(.5)
        with self.assertRaises(ValueError):
            scheduler.tick(float("inf"))
        backend = ShadowSynth()
        backend.supports_epoch_mute = False
        with self.assertRaises(ValueError):
            ShadowScheduler(backend=backend)
        json.dumps(scheduler.snapshot(), allow_nan=False)


if __name__ == "__main__":
    unittest.main()
