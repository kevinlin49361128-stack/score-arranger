"""Independent numeric checks and a small explicitly reviewed PDF reference."""
from __future__ import annotations
from collections import Counter
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import subprocess
import numpy as np
from music21 import converter

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "test-data/real-classical-20261023"
REPORT = ROOT / "docs/real-classical-20261023"

def score_events(path: Path, first_two: bool = False, include_part: bool = True) -> Counter:
    score = converter.parse(path, forceSource=True)
    result: Counter = Counter()
    for i, part in enumerate(score.parts):
        section = part.measures(1, 2) if first_two else part
        for note in section.flatten().notes:
            for pitch in note.pitches:
                result[(i if include_part else 0, str(Fraction(note.offset)), str(Fraction(note.quarterLength)), int(pitch.midi))] += 1
    return result

def count_comparison(expected: Counter, candidate: Counter) -> dict[str, object]:
    matches = sum((expected & candidate).values())
    return {"reference_events": sum(expected.values()), "candidate_events": sum(candidate.values()), "exact_matches": matches, "missing_or_changed": sum((expected - candidate).values()), "extra_or_changed": sum((candidate - expected).values()), "event_f1": 2 * matches / (sum(expected.values()) + sum(candidate.values()))}

def main() -> None:
    audio = json.loads((REPORT / "audio-results.json").read_text())
    numeric = []
    for row in audio["observations"]:
        raw = subprocess.check_output(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-i", str(DATA / row["file"]), "-map", "0:a:0", "-af", "pan=mono|c0=c0", "-ar", "48000", "-f", "f32le", "-c:a", "pcm_f32le", "-"])
        samples = np.frombuffer(raw, dtype="<f4").astype(np.float64)
        start, end = row["suggestion"]["start"], row["suggestion"]["end"]
        section = samples[int(start * 48000):int(end * 48000)]
        rms = float(20 * np.log10(np.sqrt(np.mean(section * section))))
        n = 8192
        frames = np.stack([section[i:i+n] for i in range(0, len(section)-n+1, n//2)])
        powers = np.mean(abs(np.fft.rfft(frames * np.hanning(n), axis=1)) ** 2, axis=0)
        hz = np.arange(len(powers)) * 48000 / n
        centroid = float(np.sum(powers * hz) / np.sum(powers))
        rms_delta = rms - row["metrics"]["rmsDbfs"]
        centroid_delta = centroid - row["metrics"]["centroidHz"]
        numeric.append({"file": row["file"], "ffmpeg_numpy_rms_dbfs": rms, "ffmpeg_numpy_centroid_hz": centroid, "rms_difference_db": rms_delta, "centroid_difference_hz": centroid_delta, "rms_tolerance_pass": abs(rms_delta) < .05, "centroid_tolerance_pass": abs(centroid_delta) < 10, "note": "Independent decoder/resampler; first channel, Hann power centroid; not dB SPL"})
    violin_ref = score_events(DATA / "violin-first4-reference.musicxml")
    violin_raw = score_events(DATA / "violin-first4-omr/violin-first4.mxl")
    # The following nine notes were read visually from the downloaded edition,
    # before comparison: G major, 3/8, RH/BH separated, quarter-note beat units.
    reviewed = [(0, .5, .5, 71), (0, 1, .5, 67), (1, 0, 1.5, 55),
                (0, 1.5, .5, 74), (0, 2, .5, 69), (0, 2.5, .5, 74),
                (0, 2, .5, 62), (0, 2.5, .5, 66), (1, 1.5, 1.5, 54)]
    reviewed_counter = Counter((p, str(Fraction(t)), str(Fraction(d)), m) for p, t, d, m in reviewed)
    piano_raw = score_events(DATA / "goldberg-source-page9-omr/goldberg-source-page9.mxl", first_two=True)
    workspace = json.loads((REPORT / "workflow-results.json").read_text())
    comparisons = {"violin_strict_including_part": count_comparison(violin_ref, violin_raw),
                   "violin_ignore_part_diagnostic": count_comparison(score_events(DATA / "violin-first4-reference.musicxml", include_part=False), score_events(DATA / "violin-first4-omr/violin-first4.mxl", include_part=False)),
                   "piano_reviewed_first_two_measures": {"reviewed_notes": reviewed, "source": "goldberg-source-page9.pdf, first two measures, visual inspection; excludes all later measures", **count_comparison(reviewed_counter, piano_raw)}}
    for row in workspace:
        key = row["file"] + "_workspace"
        if row["file"].startswith("violin"):
            comparisons[key] = count_comparison(violin_ref, score_events(DATA / (row["file"] + "-workspace.musicxml")))
        else:
            comparisons[key] = count_comparison(reviewed_counter, score_events(DATA / (row["file"] + "-workspace.musicxml"), first_two=True))
    hashes = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in DATA.glob("*.pdf")}
    result = {"audio_numeric_checks": numeric, "score_checks": comparisons, "pdf_hashes": hashes, "audio_accuracy": "not computed: estimated timing, no manually reviewed full audio note/onset truth"}
    (REPORT / "verification.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))

if __name__ == "__main__":
    main()
