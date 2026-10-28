"""Quarter-note playback tempo at time zero, not a general tempo-map parser."""
import xml.etree.ElementTree as ET
import json
from pathlib import Path
import pytest
from music21 import converter, tempo
from core.ir import Measure, Part, Score
from core.musicxml_supplement import _restore_initial_sound_tempo
from core import parser
from core.ir_to_music21 import ir_to_music21
from core.midi_export import export_midi


def restore(xml: str, existing: float | None = None) -> Score:
    score = Score(parts=[Part(part_id="v", name_display="V", instrument_id="violin", measures=[Measure(number=1, tempo_bpm=existing)])])
    _restore_initial_sound_tempo(score, ET.fromstring(xml).findall("part"))
    return score


@pytest.mark.parametrize("mark", ['<sound tempo="87.5"/>', '<direction><sound tempo="87.5"/></direction>'])
def test_opening_quarter_tempo(mark: str) -> None:
    score = restore(f'<score-partwise><part><measure>{mark}</measure></part></score-partwise>')
    assert score.default_tempo_bpm == 87.5
    assert score.parts[0].measures[0].tempo_bpm == 87.5


@pytest.mark.parametrize("body", [
    '<note><duration>1</duration></note><sound tempo="80"/>',
    '<direction><offset>1</offset><sound tempo="80"/></direction>',
    '<sound tempo="NaN"/>', '<sound tempo="0"/>', '<sound tempo="-5"/>',
    '<sound tempo="80"/><sound tempo="90"/>',
    '<direction><sound tempo="80"><offset>1</offset></sound></direction>',
    '<sound tempo="80" time-only="2"/>',
])
def test_does_not_move_later_tempo_or_accept_invalid_conflicting_values(body: str) -> None:
    assert restore(f'<score-partwise><part><measure>{body}</measure></part></score-partwise>').default_tempo_bpm == 120


def test_conflicting_metronome_is_not_overwritten() -> None:
    score = restore('<score-partwise><part><measure><sound tempo="80"/></measure></part></score-partwise>', 100)
    assert score.parts[0].measures[0].tempo_bpm == 100


def test_sound_offset_overrides_direction_offset() -> None:
    score = restore('<score-partwise><part><measure><direction><offset>2</offset><sound tempo="87.5"><offset>0</offset></sound></direction></measure></part></score-partwise>')
    assert score.default_tempo_bpm == 87.5


def test_actual_bach_fixture_parser_export_and_midi(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(parser, "_DISK_CACHE_DIR", tmp_path / "cache")
    parser.clear_parse_cache()
    score = parser.parse_musicxml("corpus:bach/bwv66.6")
    assert score.default_tempo_bpm == 96
    rebuilt = ir_to_music21(score)
    assert list(rebuilt.recurse().getElementsByClass(tempo.MetronomeMark))[0].getQuarterBPM() == 96
    output = tmp_path / "bach.mid"
    export_midi(rebuilt, str(output), expand_repeats=False)
    readback = converter.parse(output, quantizePost=False)
    assert list(readback.recurse().getElementsByClass(tempo.MetronomeMark))[0].getQuarterBPM() == pytest.approx(96, abs=0.01)


def test_project_load_reports_saved_target_tempo_not_source_guess(tmp_path: Path) -> None:
    from core.ir_serialize import to_dict
    from core.project_schema import make_project_v2
    from core.server import _method_load_project
    score = Score(parts=[], default_tempo_bpm=113)
    project = make_project_v2(sources=[{"source_id": "s", "path": "unavailable-original.xml"}],
        arrangements=[{"arrangement_id": "a", "name": "Test", "source_id": "s", "players": [], "assignments": [], "target_score": to_dict(score)}],
        active_arrangement_id="a")
    path = tmp_path / "test.sarr"
    path.write_text(json.dumps(project))
    before = path.read_bytes()
    result = _method_load_project({"path": str(path)})
    assert result["tempo"]["base_bpm"] == 113
    assert path.read_bytes() == before
