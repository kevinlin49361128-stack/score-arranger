from __future__ import annotations

import os
import sys
import threading
import time
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree as ET

import pytest

from core.omr.documents import load_document, prepare_document, select_candidate
from core.omr.engines import EngineInfo
from core.omr.process import run_process
from core.omr.quality import compare_scores, inspect_score
from core.omr.workflow import finalize_document, start_document
from core.omr_jobs import OmrCancelled, cancel_job, job_status
from core.omr_stitch import OmrMappingRequired, stitch_xml_files


def write_score(path: Path, parts: list[tuple[str, str, list[int], str]]) -> str:
    score = ET.Element("score-partwise", version="4.0")
    definitions = ET.SubElement(score, "part-list")
    for pid, name, numbers, step in parts:
        definition = ET.SubElement(definitions, "score-part", id=pid)
        ET.SubElement(definition, "part-name").text = name
        part = ET.SubElement(score, "part", id=pid)
        for number in numbers:
            measure = ET.SubElement(part, "measure", number=str(number))
            attributes = ET.SubElement(measure, "attributes")
            ET.SubElement(attributes, "divisions").text = "1"
            signature = ET.SubElement(attributes, "time")
            ET.SubElement(signature, "beats").text = "4"
            ET.SubElement(signature, "beat-type").text = "4"
            note = ET.SubElement(measure, "note")
            pitch = ET.SubElement(note, "pitch")
            ET.SubElement(pitch, "step").text = step
            ET.SubElement(pitch, "octave").text = "4"
            ET.SubElement(note, "duration").text = "4"
            ET.SubElement(note, "type").text = "whole"
    ET.ElementTree(score).write(path, encoding="utf-8", xml_declaration=True)
    return str(path)


def test_missing_measures_identified_before_ir_can_hide_them(tmp_path: Path) -> None:
    path = write_score(tmp_path / "missing.xml", [("P1", "Voice", [1, 2, 3, 4, 5, 6, 7, 8], "C"),
                                                 ("P2", "Piano", [2, 3, 4, 6, 7, 8], "G")])
    report = inspect_score(path)
    issue = next(i for i in report.issues if i.code == "missing_measures")
    assert report.state == "partial"
    assert issue.part_id == "P2"
    assert issue.measures == ["1", "5"]


def test_part_reorder_is_matched_by_identity(tmp_path: Path) -> None:
    first = write_score(tmp_path / "a.xml", [("P1", "Violin", [1], "C"), ("P2", "Cello", [1], "G")])
    second = write_score(tmp_path / "b.xml", [("P1", "Cello", [2], "A"), ("P2", "Violin", [2], "D")])
    out = tmp_path / "out.xml"
    provenance = stitch_xml_files([first, second], str(out))
    root = ET.parse(out).getroot()
    assert [n.text for n in root.findall("part[@id='P1']/measure/note/pitch/step")] == ["C", "D"]
    assert [n.text for n in root.findall("part[@id='P2']/measure/note/pitch/step")] == ["G", "A"]
    assert len(provenance) == 2


@pytest.mark.parametrize("parts", [
    [("P1", "Violin", [2], "D"), ("P2", "Flute", [2], "E")],
    [("P1", "Violin", [2], "D"), ("P2", "Cello", [2, 3], "E")],
])
def test_stitch_does_not_drop_or_shift_unmatched_parts(tmp_path: Path, parts: list) -> None:
    first = write_score(tmp_path / "a.xml", [("P1", "Violin", [1], "C"), ("P2", "Cello", [1], "G")])
    second = write_score(tmp_path / "b.xml", parts)
    with pytest.raises(OmrMappingRequired):
        stitch_xml_files([first, second], str(tmp_path / "out.xml"))
    assert not (tmp_path / "out.xml").exists()


def test_compare_exposes_note_difference_without_voting(tmp_path: Path) -> None:
    a = write_score(tmp_path / "a.xml", [("P1", "Piano", [1], "C")])
    b = write_score(tmp_path / "b.xml", [("P1", "Piano", [1], "D")])
    comparison = compare_scores(a, b)
    assert comparison["aligned"]
    assert comparison["differences"][0]["measure"] == "1"
    assert "winner" not in comparison


def test_cancel_reaps_running_process(tmp_path: Path) -> None:
    cancel = threading.Event()
    pidfile = tmp_path / "pid"
    command = [sys.executable, "-c",
               "import os,time,pathlib;pathlib.Path(__import__('sys').argv[1]).write_text(str(os.getpid()));time.sleep(30)", str(pidfile)]
    def request_cancel() -> None:
        deadline = time.monotonic() + 3
        while not pidfile.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        cancel.set()
    thread = threading.Thread(target=request_cancel)
    thread.start()
    started = time.monotonic()
    with pytest.raises(OmrCancelled):
        run_process(command, tmp_path / "process.log", cancel, 10)
    thread.join()
    assert time.monotonic() - started < 4
    with pytest.raises(ProcessLookupError):
        os.kill(int(pidfile.read_text()), 0)


def wait_job(job_id: str) -> dict:
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        status = job_status(job_id)
        assert status is not None
        if status["state"] != "running":
            return status
        time.sleep(0.01)
    pytest.fail("作業未完成")


def test_nine_pages_candidates_retry_cache_and_explicit_exclusion(tmp_path: Path, monkeypatch) -> None:
    import pypdfium2 as pdfium
    monkeypatch.setenv("SCORE_ARRANGER_OMR_HOME", str(tmp_path / "documents"))
    source = tmp_path / "nine.pdf"
    with pdfium.PdfDocument.new() as pdf:
        for _ in range(9):
            pdf.new_page(72, 72).close()
        pdf.save(source)
    info = EngineInfo("homr", "homr", True, "fixture", "", "")
    calls: list[int] = []
    def transcribe(engine, pdf, image, output, cancel, timeout) -> dict:
        number = int(pdf.parent.name)
        calls.append(number)
        path = write_score(output / "score.xml", [("P1", "Piano", [number], "C")])
        log = output / "engine.log"
        log.write_text("")
        return {"musicxml_paths": [path], "native_paths": [], "exit_code": 0,
                "log_path": str(log), "engine_warnings": [], "truncated": False, "metadata": {}}
    with patch("core.omr.workflow.engine_info", return_value=info), patch("core.omr.workflow.transcribe_page", side_effect=transcribe):
        first = wait_job(start_document({"path": str(source), "engine": "homr"}))
        assert first["state"] == "done", first
        assert calls == list(range(1, 10))
        assert first["chunks_done"] == first["chunks_total"] == 9
        doc_id = first["document_id"]
        original = load_document(doc_id)["pages"][8]["selected_id"]
        wait_job(start_document({"document_id": doc_id, "engine": "homr"}))
        assert len(calls) == 9
        wait_job(start_document({"document_id": doc_id, "engine": "homr", "pages": [9], "force": True}))
        page = load_document(doc_id)["pages"][8]
        assert len(calls) == 10
        assert len(page["candidates"]) == 2 and page["selected_id"] == original
        finished = finalize_document(doc_id)
        assert len(ET.parse(finished["musicxml_path"]).findall("part/measure")) == 9
        select_candidate(doc_id, 9, None)
        with pytest.raises(ValueError, match="第 9 頁"):
            finalize_document(doc_id, True)
        select_candidate(doc_id, 9, None, "測試：文字說明頁")
        with pytest.raises(ValueError, match="核對"):
            finalize_document(doc_id)
        final = finalize_document(doc_id, True)
        assert final["issues"][0]["code"] == "excluded_page"


def test_cancel_unknown_job_is_false() -> None:
    assert cancel_job("not-a-job") is False


def one_page_document(tmp_path, monkeypatch):
    import pypdfium2 as pdfium
    monkeypatch.setenv("SCORE_ARRANGER_OMR_HOME", str(tmp_path / "documents"))
    source = tmp_path / "one.pdf"
    with pdfium.PdfDocument.new() as pdf:
        pdf.new_page(72, 72).close()
        pdf.save(source)
    return prepare_document(str(source))["document_id"]


def test_manual_candidate_keeps_selection_and_edit_copy_is_independent(tmp_path, monkeypatch):
    from core.omr.workflow import import_edit, editable_copy, candidate_xml
    doc_id = one_page_document(tmp_path, monkeypatch)
    source = write_score(tmp_path / "manual.xml", [("P1", "Piano", [1], "C")])
    first = import_edit(doc_id, 1, source)["pages"][0]["selected_id"]
    write_score(Path(source), [("P1", "Piano", [1], "D")])
    doc = import_edit(doc_id, 1, source)
    assert doc["pages"][0]["selected_id"] == first
    assert len(doc["pages"][0]["candidates"]) == 2
    assert "<step>C</step>" in candidate_xml(doc_id, 1, first)
    assert candidate_xml(doc_id, 1, first).startswith("<?xml")
    copy = Path(editable_copy(doc_id, 1, first)["path"])
    copy.write_text("edited externally")
    assert "<step>C</step>" in candidate_xml(doc_id, 1, first)


def test_multi_outputs_require_selection_and_preserve_other_output(tmp_path, monkeypatch):
    from core.omr.documents import append_candidate
    doc_id = one_page_document(tmp_path, monkeypatch)
    paths = [write_score(tmp_path / f"{i}.xml", [("P1", "Piano", [1], step)]) for i, step in enumerate(["C", "D"])]
    append_candidate(doc_id, 1, {"id": "two", "state": "partial", "musicxml_paths": paths,
                                "engine": "audiveris", "issues": [], "native_paths": []})
    assert load_document(doc_id)["pages"][0]["selected_id"] is None
    with pytest.raises(ValueError, match="尚無可用"):
        finalize_document(doc_id, True)
    select_candidate(doc_id, 1, "two", output_index=1)
    with pytest.raises(ValueError, match="核對"):
        finalize_document(doc_id)
    final = finalize_document(doc_id, True)
    assert "<step>D</step>" in Path(final["musicxml_path"]).read_text()
    assert Path(paths[0]).is_file()


def test_failed_candidate_cannot_replace_selection(tmp_path, monkeypatch):
    from core.omr.documents import append_candidate
    doc_id = one_page_document(tmp_path, monkeypatch)
    path = write_score(tmp_path / "failed.xml", [("P1", "Piano", [1], "C")])
    append_candidate(doc_id, 1, {"id": "failed", "state": "failed", "musicxml_paths": [path]})
    assert load_document(doc_id)["pages"][0]["selected_id"] is None
    with pytest.raises(ValueError, match="找不到"):
        select_candidate(doc_id, 1, "failed")


def test_one_failed_page_does_not_drop_following_pages(tmp_path, monkeypatch):
    import pypdfium2 as pdfium
    monkeypatch.setenv("SCORE_ARRANGER_OMR_HOME", str(tmp_path / "documents"))
    source = tmp_path / "three.pdf"
    with pdfium.PdfDocument.new() as pdf:
        for _ in range(3):
            pdf.new_page(72, 72).close()
        pdf.save(source)
    info = EngineInfo("smt", "SMT", True, "fixture", "", "")
    def transcribe(engine, pdf, image, output, cancel, timeout):
        if pdf.parent.name == "00002":
            raise RuntimeError("model failure")
        path = write_score(output / "result.xml", [("P1", "Piano", [1], "C")])
        return {"musicxml_paths": [path], "native_paths": [], "exit_code": 0,
                "log_path": str(output / "log"), "engine_warnings": [], "truncated": False, "metadata": {}}
    with patch("core.omr.workflow.engine_info", return_value=info), patch("core.omr.workflow.transcribe_page", side_effect=transcribe):
        job = wait_job(start_document({"path": str(source), "engine": "smt"}))
    assert job["chunks_done"] == 3
    assert [p["candidates"][0]["state"] for p in job["result"]["pages"]] == ["ready", "failed", "ready"]
    with pytest.raises(ValueError, match="第 2 頁"):
        finalize_document(job["document_id"], True)


def test_part_mapping_rewrites_instrument_references(tmp_path):
    first = write_score(tmp_path / "first.xml", [("A", "Piano", [1], "C")])
    second = write_score(tmp_path / "second.xml", [("B", "Piano", [2], "D")])
    for path, instrument in [(first, "a-instrument"), (second, "b-instrument")]:
        root = ET.parse(path).getroot()
        score_instrument = ET.SubElement(root.find("part-list/score-part"), "score-instrument", id=instrument)
        ET.SubElement(score_instrument, "instrument-name").text = "Piano"
        ET.SubElement(root.find("part/measure/note"), "instrument", id=instrument)
        ET.ElementTree(root).write(path)
    out = tmp_path / "merged.xml"
    stitch_xml_files([first, second], str(out))
    assert [n.get("id") for n in ET.parse(out).findall("part/measure/note/instrument")] == ["a-instrument", "a-instrument"]


@pytest.mark.skipif(os.name == "nt", reason="POSIX server shutdown")
def test_server_shutdown_stops_owned_child(tmp_path):
    import subprocess
    child_file = tmp_path / "child.pid"
    script = '''
import json,sys,threading
from pathlib import Path
from core.omr.process import run_process
from core.server import serve
ready = threading.Event()
def worker():
    try:
        run_process([sys.executable, "-c", "import os,time,pathlib,sys;pathlib.Path(sys.argv[1]).write_text(str(os.getpid()));time.sleep(60)", sys.argv[1]], Path(sys.argv[1]).with_suffix(".log"), threading.Event())
    except Exception:
        pass
threading.Thread(target=worker, daemon=True).start()
serve()
'''
    process = subprocess.Popen([sys.executable, "-c", script, str(child_file)], stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert '"type": "ready"' in process.stdout.readline()
        deadline = time.monotonic() + 5
        while not child_file.exists() and time.monotonic() < deadline:
            time.sleep(0.02)
        assert child_file.exists()
        process.terminate()
        process.wait(timeout=8)
        with pytest.raises(ProcessLookupError):
            os.kill(int(child_file.read_text()), 0)
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=2)
        for stream in (process.stdin, process.stdout, process.stderr):
            stream.close()


def test_preview_inherits_previous_meter_without_changing_candidate(tmp_path, monkeypatch):
    import pypdfium2 as pdfium
    from core.omr.workflow import import_edit, candidate_xml
    monkeypatch.setenv("SCORE_ARRANGER_OMR_HOME", str(tmp_path / "documents"))
    source = tmp_path / "two.pdf"
    with pdfium.PdfDocument.new() as pdf:
        for _ in range(2):
            pdf.new_page(72, 72).close()
        pdf.save(source)
    doc_id = prepare_document(str(source))["document_id"]
    first = write_score(tmp_path / "a.xml", [("P1", "Piano", [1], "C")])
    second = write_score(tmp_path / "b.xml", [("P1", "Piano", [2], "D")])
    root = ET.parse(second).getroot()
    attr = root.find("part/measure/attributes")
    attr.remove(attr.find("time"))
    ET.ElementTree(root).write(second)
    import_edit(doc_id, 1, first)
    doc = import_edit(doc_id, 2, second)
    candidate = doc["pages"][1]["candidates"][0]
    xml = candidate_xml(doc_id, 2, candidate["id"])
    assert ET.fromstring(xml).findtext("part/measure/attributes/time/beats") == "4"
    assert ET.parse(candidate["musicxml_paths"][0]).find("part/measure/attributes/time") is None


def test_inspect_score_reports_empty_beat_type_instead_of_crashing(tmp_path):
    from core.omr.quality import inspect_score
    path = tmp_path / "empty-beat-type.musicxml"
    path.write_text(
        '<score-partwise><part-list><score-part id="P1"><part-name>V</part-name></score-part></part-list>'
        '<part id="P1"><measure number="1"><attributes><divisions>1</divisions>'
        '<time><beats>4</beats><beat-type/></time></attributes>'
        '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>'
        '</measure></part></score-partwise>'
    )
    assert "invalid_duration" in [issue.code for issue in inspect_score(path).issues]
