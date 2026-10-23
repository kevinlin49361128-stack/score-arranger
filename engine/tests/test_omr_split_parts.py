from __future__ import annotations
import json
from pathlib import Path
from xml.etree import ElementTree as ET
import pytest
from core.omr.documents import append_candidate, document_dir, prepare_document
from core.omr.quality import inspect_score
from core.omr.workflow import finalize_document, reviewed_document


def fixture(path: Path, names: tuple[str, str] = ("Violin", "Vln."),
            activity: tuple[set[int], set[int]] = ({1, 2}, {3, 4})) -> Path:
    root = ET.Element("score-partwise", version="4.0")
    definitions = ET.SubElement(root, "part-list")
    for index, name in enumerate(names):
        pid = f"P{index + 1}"
        definition = ET.SubElement(definitions, "score-part", id=pid)
        ET.SubElement(definition, "part-name").text = name
        part = ET.SubElement(root, "part", id=pid)
        for number in range(1, 5):
            measure = ET.SubElement(part, "measure", number=str(number))
            attributes = ET.SubElement(measure, "attributes")
            ET.SubElement(attributes, "divisions").text = "1"
            note = ET.SubElement(measure, "note")
            if number in activity[index]:
                pitch = ET.SubElement(note, "pitch")
                ET.SubElement(pitch, "step").text = "G"
                ET.SubElement(pitch, "octave").text = "4"
            else:
                ET.SubElement(note, "rest")
            ET.SubElement(note, "duration").text = "4"
            ET.SubElement(note, "type").text = "whole"
    ET.ElementTree(root).write(path, encoding="utf-8", xml_declaration=True)
    return path


def test_complementary_aliases_warn_with_evidence_without_modification(tmp_path: Path) -> None:
    source = fixture(tmp_path / "split.xml")
    original = source.read_bytes()
    quality = inspect_score(source)
    assert quality.state == "partial"
    issue = next(i for i in quality.issues if i.code == "possible_split_part")
    assert issue.related_part_ids == ["P1", "P2"]
    assert issue.evidence == {"active_measures": {"P1": ["1", "2"], "P2": ["3", "4"]}, "automatic_merge": False}
    assert "真正交替聲部" in issue.message
    assert len(quality.parts) == 2 and source.read_bytes() == original


@pytest.mark.parametrize("names,activity", [
    (("Violin I", "Violin II"), ({1, 2}, {3, 4})),
    (("Violin 1", "Violin 2"), ({1, 2}, {3, 4})),
    (("Violin", "Vln."), ({1, 2, 3}, {2, 3, 4})),
    (("Violin", "Vln."), ({1, 3}, {2, 4})),
    (("Violin", "Cello"), ({1, 2}, {3, 4})),
    (("Piano", "Piano"), ({1, 2}, {3, 4})),
    (("Violin", "Vln."), ({1}, {2, 3, 4})),
])
def test_regular_parts_remain_distinct_without_split_warning(tmp_path: Path, names: tuple,
                                                            activity: tuple) -> None:
    source = fixture(tmp_path / "normal.xml", names, activity)
    original = source.read_bytes()
    quality = inspect_score(source)
    assert not any(i.code == "possible_split_part" for i in quality.issues)
    assert len(quality.parts) == 2 and source.read_bytes() == original


def test_old_candidate_warns_on_read_and_finalize_without_rewriting_history(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import pypdfium2 as pdfium
    monkeypatch.setenv("SCORE_ARRANGER_OMR_HOME", str(tmp_path / "documents"))
    pdf_path = tmp_path / "source.pdf"
    with pdfium.PdfDocument.new() as pdf:
        pdf.new_page(72, 72).close()
        pdf.save(pdf_path)
    document = prepare_document(str(pdf_path))
    source = fixture(tmp_path / "split.xml")
    append_candidate(document["document_id"], 1, {"id": "old", "state": "ready", "engine": "audiveris", "issues": [], "musicxml_paths": [str(source)]})
    manifest = document_dir(document["document_id"]) / "manifest.json"
    original = manifest.read_bytes()
    reviewed = reviewed_document(document["document_id"])
    assert reviewed["pages"][0]["candidates"][0]["state"] == "partial"
    assert reviewed["pages"][0]["candidates"][0]["issues"][0]["code"] == "possible_split_part"
    assert manifest.read_bytes() == original
    assert json.loads(original)["pages"][0]["candidates"][0]["state"] == "ready"
    with pytest.raises(ValueError, match="核對"):
        finalize_document(document["document_id"])
