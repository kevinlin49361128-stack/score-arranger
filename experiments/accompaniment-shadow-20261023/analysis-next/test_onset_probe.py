from __future__ import annotations

import unittest
from onset_probe import NoteBoundaryPhase


def events() -> list[dict[str, object]]:
    return [{'kind': 'attack', 'traversal_quarter': i, 'duration_quarter': 1,
             'pitches': [69 + i]} for i in range(10)]


class OnsetAblationTests(unittest.TestCase):
    def test_long_note_interpolates_without_raw_frame_false_precision(self) -> None:
        follower = NoteBoundaryPhase(events(), 2)
        self.assertEqual(follower.push(.1, .1, True), 0)
        self.assertAlmostEqual(follower.push(.3, .9, True), .4)
        self.assertAlmostEqual(follower.push(.4, .9, True), .6)

    def test_stuck_path_never_crosses_next_unobserved_attack(self) -> None:
        follower = NoteBoundaryPhase(events(), 2)
        follower.push(.1, .2, True)
        self.assertLess(follower.push(5, .9, True), 1)

    def test_skipped_first_note_is_latched_rejection(self) -> None:
        follower = NoteBoundaryPhase(events(), 2)
        self.assertIsNone(follower.push(.1, 1.2, True))
        self.assertIsNone(follower.push(.2, .1, True))

    def test_silence_does_not_start_or_advance_the_score(self) -> None:
        follower = NoteBoundaryPhase(events(), 2)
        self.assertIsNone(follower.push(.1, 3, False))
        self.assertEqual(follower.index, -1)
        self.assertEqual(follower.push(.2, .1, True), 0)

    def test_raw_backward_event_jump_is_rejected(self) -> None:
        follower = NoteBoundaryPhase(events(), 2)
        follower.push(.1, .1, True)
        follower.push(.6, 1.1, True)
        self.assertIsNone(follower.push(.7, .9, True))

    def test_time_is_strictly_causal(self) -> None:
        follower = NoteBoundaryPhase(events(), 2)
        follower.push(.1, .1, True)
        with self.assertRaises(ValueError):
            follower.push(.1, .1, True)

    def test_future_changes_cannot_change_emitted_prefix(self) -> None:
        a, b = NoteBoundaryPhase(events(), 2), NoteBoundaryPhase(events(), 2)
        prefix_a = [a.push(i / 30, min(.9, i / 15), True) for i in range(1, 15)]
        prefix_b = [b.push(i / 30, min(.9, i / 15), True) for i in range(1, 15)]
        a.push(.5, 1.0, True)
        b.push(.5, 9.0, True)
        self.assertEqual(prefix_a, prefix_b)


if __name__ == '__main__':
    unittest.main()
