"""Run the installed OMR on two isolated pages, then inspect actual MIDI output."""
from __future__ import annotations
from dataclasses import asdict
import json
from pathlib import Path
import time
import pypdfium2
from core.omr.audiveris import detect_audiveris, pdf_to_musicxml
from core.omr.benchmark import compare
from core.server import _method_audio_to_musicxml, _method_amt_status
from core.midi_export import export_midi
from core.parser import _to_sounding_safe
from music21 import converter

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "test-data/real-classical-20261023"
REPORT = ROOT / "docs/real-classical-20261023"

def main() -> None:
    results: dict[str, object] = {"audiveris": asdict(detect_audiveris()), "pages": [], "amt": []}
    for name in ["violin-first4", "goldberg-source-page9"]:
        with pypdfium2.PdfDocument(DATA / (name + ".pdf")) as pdf:
            page_count = len(pdf)
        row: dict[str, object] = {"name": name, "input_pages": page_count, "reference_kind": "digitally re-engraved real composition, exact source MusicXML" if name.startswith("violin") else "downloaded edition page; no reviewed full-page MusicXML truth"}
        start = time.monotonic()
        try:
            xml = pdf_to_musicxml(str(DATA / (name + ".pdf")), str(DATA / (name + "-omr")), timeout_sec=180)
            row["musicxml"] = str(Path(xml).relative_to(ROOT))
            score = converter.parse(xml, forceSource=True)
            row["parts"] = len(score.parts)
            row["measures"] = [len(p.getElementsByClass("Measure")) for p in score.parts]
            row["note_events"] = sum(len(n.pitches) for n in score.recurse().notes)
            midi = DATA / (name + "-omr.mid")
            export_midi(_to_sounding_safe(score), str(midi), expand_repeats=False)
            parsed = converter.parse(midi, quantizePost=False)
            row["midi_bytes"] = midi.stat().st_size
            row["midi_notes"] = sum(len(n.pitches) for n in parsed.recurse().notes)
            row["midi_header"] = midi.read_bytes()[:4].decode("ascii")
            row["state"] = "converted_needs_review"
            row["first_measures"] = [[{"number": m.number, "notes": [{"offset": float(n.offset), "duration": float(n.quarterLength), "pitches": [int(p.midi) for p in n.pitches], "voice": n.activeSite.id if n.activeSite else None} for n in m.recurse().notes]} for m in list(part.getElementsByClass("Measure"))[:2]] for part in score.parts]
            if name.startswith("violin"):
                row["comparison"] = compare(str(DATA / "violin-first4-reference.musicxml"), xml, by_index=True)
        except Exception as error:
            row["state"] = "failed"
            row["error"] = str(error)
        row["elapsed_seconds"] = time.monotonic() - start
        results["pages"].append(row)
        (REPORT / "omr-results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2, default=str) + "\n")
        print(json.dumps(row, ensure_ascii=False, default=str), flush=True)
    for engine in ["basic-pitch", "transkun"]:
        row = {"engine": engine, "status": _method_amt_status({"engine": engine})}
        # This executes the existing failure path; no inference is claimed.
        try:
            output = _method_audio_to_musicxml({"engine": engine, "path": str(DATA / "piano-var4.flac"), "output_dir": str(DATA / (engine + "-output"))})
            row["result"] = output
        except Exception as error:
            row["inference"] = "not_run"
            row["error"] = str(error)
        results["amt"].append(row)
    (REPORT / "omr-results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2, default=str) + "\n")

if __name__ == "__main__":
    main()
