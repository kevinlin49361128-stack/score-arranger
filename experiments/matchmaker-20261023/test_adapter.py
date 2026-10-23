"""Synthetic contract tests, not real violin accuracy/latency measurements."""
from __future__ import annotations

from dataclasses import replace
import unittest

import runtime
import librosa
import numpy as np

from adapter import CausalChroma, FeatureConfig, FeatureFrame, PCMChunk, PCMStream, MatchmakerAdapter
from matchmaker.dp.oltw_arzt import OnlineTimeWarpingArztFrame


class ContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cfg = FeatureConfig()
        cls.chroma = CausalChroma(cls.cfg)

    def sine(self, n: int = 3200) -> np.ndarray:
        return (.2 * np.sin(2 * np.pi * 440 * np.arange(n) / 48000)).astype(np.float32)

    def test_fixed_chroma_matches_librosa_center_false(self) -> None:
        x = self.sine()
        expected = librosa.feature.chroma_stft(y=x, sr=48000, n_fft=3200,
                                               hop_length=1600, tuning=0, norm=np.inf, center=False)
        np.testing.assert_allclose(self.chroma(x), expected[:, 0], rtol=2e-5, atol=2e-6)

    def test_silence_frequency_and_amplitude_scaling(self) -> None:
        np.testing.assert_array_equal(self.chroma(np.zeros(3200, np.float32)), np.zeros(12))
        self.assertEqual(int(np.argmax(self.chroma(self.sine()))), 9)  # A, C=0
        np.testing.assert_allclose(self.chroma(self.sine() * .1), self.chroma(self.sine()), atol=2e-6)

    def test_pcm_timestamp_is_trailing_window(self) -> None:
        stream = PCMStream(self.chroma)
        self.assertEqual(stream.push(PCMChunk(1, 0, 0, 48000, self.sine(1600))), [])
        frame = stream.push(PCMChunk(1, 1, 1600, 48000, self.sine(1600)))[0]
        self.assertEqual((frame.first_sample, frame.end_sample), (0, 3200))
        self.assertAlmostEqual(frame.available_seconds, 3200 / 48000)
        self.assertAlmostEqual(frame.available_seconds - frame.center_seconds, 1600 / 48000)

    def test_future_audio_cannot_change_prefix(self) -> None:
        rng = np.random.default_rng(20261023)
        a = rng.normal(0, .1, 32000).astype(np.float32)
        b = a.copy(); b[16000:] = rng.normal(0, 1, 16000)
        def run(x: np.ndarray) -> list[FeatureFrame]:
            stream = PCMStream(self.chroma)
            return [f for seq, start in enumerate(range(0, len(x), 1600))
                    for f in stream.push(PCMChunk(1, seq, start, 48000, x[start:start+1600]))]
        left, right = run(a), run(b)
        self.assertEqual(len(left), len(right))
        for fa, fb in zip(left, right):
            if fa.end_sample <= 16000:
                np.testing.assert_array_equal(fa.vector, fb.vector)

    def test_variable_chunk_lengths_produce_same_frames(self) -> None:
        x = self.sine(20000)
        def run(size: int) -> list[FeatureFrame]:
            stream = PCMStream(self.chroma)
            return [f for seq, start in enumerate(range(0, len(x), size))
                    for f in stream.push(PCMChunk(1, seq, start, 48000, x[start:start+size]))]
        left, right = run(1600), run(777)
        self.assertEqual([(f.first_sample, f.end_sample) for f in left],
                         [(f.first_sample, f.end_sample) for f in right])
        for fa, fb in zip(left, right): np.testing.assert_array_equal(fa.vector, fb.vector)

    def test_gap_flushes_overlap_and_preserves_source_index(self) -> None:
        s = PCMStream(self.chroma)
        s.push(PCMChunk(1, 0, 0, 48000, self.sine(1600)))
        self.assertEqual(s.push(PCMChunk(1, 2, 3200, 48000, self.sine(1600))), [])
        f = s.push(PCMChunk(1, 3, 4800, 48000, self.sine(1600)))[0]
        self.assertEqual((f.first_sample, f.end_sample), (3200, 6400))
        self.assertEqual(s.gaps, [{"from_sample": 1600, "to_sample": 3200, "sequence": 2}])

    def test_duplicate_reordered_and_old_epoch_rejected(self) -> None:
        s = PCMStream(self.chroma)
        s.push(PCMChunk(1, 0, 0, 48000, self.sine(1600)))
        for c in [PCMChunk(1, 0, 1600, 48000, self.sine(1600)),
                  PCMChunk(1, 1, 0, 48000, self.sine(1600))]:
            with self.assertRaises(ValueError): s.push(c)
        s.reset(2)
        with self.assertRaises(ValueError): s.push(PCMChunk(1, 0, 0, 48000, self.sine(1600)))
        self.assertEqual(s.push(PCMChunk(2, 0, 0, 48000, self.sine(1600))), [])

    def test_invalid_pcm_does_not_advance_stream(self) -> None:
        for x, rate in [(np.zeros(0, np.float32), 48000), (np.array([np.nan], np.float32), 48000),
                        (np.zeros((3, 2), np.float32), 48000), (self.sine(), 44100)]:
            s = PCMStream(self.chroma)
            with self.assertRaises(ValueError): s.push(PCMChunk(1, 0, 0, rate, x))
            self.assertEqual(s.expected_sample, 0)
            self.assertEqual(len(s.push(PCMChunk(1, 0, 0, 48000, self.sine()))), 1)

    def test_large_indices_not_32bit_wrapped(self) -> None:
        s = PCMStream(self.chroma)
        f = s.push(PCMChunk(1, 0, 10**12, 48000, self.sine()))[0]
        self.assertEqual(f.end_sample, 10**12 + 3200)

    def make_adapter(self) -> tuple[MatchmakerAdapter, np.ndarray]:
        rng = np.random.default_rng(20261023)
        reference = rng.random((64, 12), dtype=np.float32)
        quarters = np.arange(64, dtype=np.float32) / 30
        return MatchmakerAdapter(reference, quarters, quarters), reference

    def test_released_api_requires_frame_to_quarter_mapping(self) -> None:
        with self.assertRaises(ValueError):
            OnlineTimeWarpingArztFrame(np.ones((10, 12), np.float32), np.arange(10, dtype=np.float32))

    def test_known_features_follow_and_reset_deterministically(self) -> None:
        a, reference = self.make_adapter()
        def run(epoch: int) -> list[float]:
            return [a.push(FeatureFrame(epoch, i, i*1600, i*1600+3200, 48000,
                                        self.cfg.digest, vector, .1))["traversal_quarter"]
                    for i, vector in enumerate(reference)]
        first = run(1)
        # Released Cython loop starts at reference frame 1 even for an exact
        # first vector. Keep this API observation explicit, not "zero error".
        self.assertAlmostEqual(first[0], 1/30, places=6)
        np.testing.assert_allclose(first[1:], np.arange(1, 64)/30, atol=1e-6)
        a.reset(2)
        self.assertEqual(first, run(2))

    def test_feature_epoch_config_order_and_nan_guard(self) -> None:
        a, reference = self.make_adapter()
        frame = FeatureFrame(1, 0, 0, 3200, 48000, self.cfg.digest, reference[0], .1)
        for bad in [replace(frame, epoch=2), replace(frame, config_hash="bad"),
                    replace(frame, vector=np.full(12, np.nan, np.float32)),
                    replace(frame, vector=np.zeros(11, np.float32)), replace(frame, end_sample=0),
                    replace(frame, first_sample=-1), replace(frame, first_sample=.5)]:
            with self.assertRaises(ValueError): a.push(bad)
        a.push(frame)
        with self.assertRaises(ValueError): a.push(frame)

    def test_invalid_reference_rejected(self) -> None:
        with self.assertRaises(ValueError):
            MatchmakerAdapter(np.ones((2, 12), np.float32), np.array([1, 0], np.float32), np.arange(2))

    def test_fractional_sample_index_or_invalid_frame_rate_rejected(self) -> None:
        stream = PCMStream(self.chroma)
        with self.assertRaises(ValueError):
            stream.push(PCMChunk(1, 0, .5, 48000, self.sine()))
        for cfg in [FeatureConfig(hop=0), FeatureConfig(window=1000), FeatureConfig(hop=1599)]:
            with self.assertRaises(ValueError): CausalChroma(cfg)


if __name__ == "__main__":
    unittest.main(verbosity=2)
