"""Prepare local derivatives and score references without normalizing recordings."""
from __future__ import annotations
import csv
import hashlib
import json
from pathlib import Path
import subprocess
from music21 import converter, metadata
from core.midi_export import export_midi

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "test-data/real-classical-20261023"
REPORT = ROOT / "docs/real-classical-20261023"

def main() -> None:
    crop = DATA / "violin-mov2-first90.wav"
    if not crop.exists():
        subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-n", "-i", str(DATA / "violin-john-garner_bwv1002_mov2.mp3"), "-t", "90", "-c:a", "pcm_s16le", str(crop)], check=True)
    results: list[dict[str, object]] = []
    metadata_rows = list(csv.DictReader((DATA / "sources/info.csv").open()))
    for movement in [2, 6]:
        score = converter.parse(DATA / f"scores-bwv1002_mov{movement}.mxl")
        expanded = score.expandRepeats()
        listed = list(csv.DictReader((DATA / f"notes-john-garner_bwv1002_mov{movement}.csv").open()))
        alignments = list(csv.DictReader((DATA / f"alignments-john-garner_bwv1002_mov{movement}.csv").open()))
        events = [n for n in expanded.recurse().notes]
        assert len(listed) == len(events) == len(alignments)
        assert all(len(n.pitches) == 1 and int(n.pitch.midi) == int(r["pitch"]) for n, r in zip(events, listed))
        metadata_row = next(r for r in metadata_rows if r["filename"] == f"john-garner_bwv1002_mov{movement}")
        h, minute, second = map(float, metadata_row["start"].split(":"))
        source_offset = h * 3600 + minute * 60 + second
        notes = [{"measure": n.measureNumber, "midi": int(n.pitch.midi), "start": float(a["start"]) + source_offset, "end": float(a["end"]) + source_offset} for n, a in zip(events, alignments)]
        unexpanded = [{"measure": n.measureNumber, "midi": int(n.pitch.midi)} for n in score.recurse().notes]
        (DATA / f"follow-mov{movement}.json").write_text(json.dumps({"notes": notes, "unexpanded": unexpanded, "source_offset_seconds": source_offset, "timing": "estimated dataset alignment plus info.csv original-file crop offset; not reviewed ground truth"}))
        score.write("musicxml", fp=DATA / f"violin-mov{movement}.musicxml")
        midi = DATA / f"violin-mov{movement}.mid"
        export_midi(score, str(midi), expand_repeats=False)
        exported = converter.parse(midi, quantizePost=False)
        before = [int(n.pitch.midi) for n in score.recurse().notes]
        after = [int(n.pitch.midi) for n in exported.recurse().notes]
        results.append({"movement": movement, "score_notes": len(before), "alignment_rows": len(notes), "alignment_pitches_match_expanded_score": True, "midi_pitch_sequence_preserved": before == after, "midi_bytes": midi.stat().st_size})
        if movement == 2:
            excerpt = score.measures(1, 4)
            excerpt.metadata = metadata.Metadata()
            excerpt.metadata.title = "Bach BWV 1002 Double - first four measures (public domain reference)"
            excerpt.write("musicxml", fp=DATA / "violin-first4-reference.musicxml")
    (REPORT / "score-preparation.json").write_text(json.dumps({"scores": results, "derivative": {"file": crop.name, "source": "violin-john-garner_bwv1002_mov2.mp3", "start_seconds": 0, "duration_seconds": 90, "conversion": "ffmpeg PCM s16le, no normalization, original sample rate/channels", "sha256": hashlib.sha256(crop.read_bytes()).hexdigest()}}, indent=2) + "\n")

if __name__ == "__main__":
    main()
