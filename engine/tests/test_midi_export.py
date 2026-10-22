"""Synthetic conversion regressions, independent of OMR or real recordings."""
from pathlib import Path
import pytest
from music21 import bar, converter, instrument, meter, note, spanner, stream, tempo, tie
from core.ir_to_music21 import ir_to_music21
from core.parser import parse_musicxml
from core.midi_export import export_midi, prepare_midi
from core.server import _method_export_target_midi


def score_fixture() -> stream.Score:
    score = stream.Score()
    part = stream.Part()
    score.append(part)
    for number, pitch in enumerate(["C5", "D5"], 1):
        measure = stream.Measure(number=number)
        if number == 1:
            measure.append(meter.TimeSignature("4/4"))
        measure.append(tempo.MetronomeMark(number=60 if number == 1 else 90))
        measure.append(note.Note(pitch, quarterLength=4))
        part.append(measure)
    part.measure(1).leftBarline = bar.Repeat(direction="start")
    part.measure(2).rightBarline = bar.Repeat(direction="end", times=3)
    return score


def pitch_count(path: Path) -> int:
    return sum(len(n.pitches) for n in converter.parse(path, quantizePost=False).recurse().notes)


def test_ir_repeat_round_trip_and_midi(tmp_path):
    source = tmp_path / "source.musicxml"
    score_fixture().write("musicxml", fp=source)
    ir = parse_musicxml(str(source))
    assert ir.parts[0].measures[-1].repeat_times == 3
    rebuilt = ir_to_music21(ir)
    for expand, expected in [(False, 2), (True, 6)]:
        path = tmp_path / f"{expand}.mid"
        export_midi(rebuilt, str(path), expand_repeats=expand)
        assert pitch_count(path) == expected
    assert len(rebuilt.recurse().notes) == 2
    assert [t.number for t in rebuilt.recurse().getElementsByClass(tempo.MetronomeMark)] == [60, 90]


def test_source_exports_without_arrangement_and_preserves_input(tmp_path):
    source = tmp_path / "source.musicxml"
    score_fixture().write("musicxml", fp=source)
    original = source.read_bytes()
    path = tmp_path / "original.mid"
    result = _method_export_target_midi({"source_path": str(source), "path": str(path), "expand_repeats": True})
    assert result["size_bytes"] > 0 and pitch_count(path) == 6
    assert source.read_bytes() == original


def test_tie_pickup_and_transposing_source(tmp_path):
    score=stream.Score(); part=stream.Part();score.append(part)
    part.insert(0,instrument.Clarinet())
    for i in [0,1]:
        m=stream.Measure(number=i);m.append(meter.TimeSignature("4/4"))
        n=note.Note("C5",quarterLength=1);n.tie=tie.Tie("start" if i==0 else "stop");m.append(n);part.append(m)
    source=tmp_path/"clarinet.musicxml";score.write("musicxml",fp=source)
    path=tmp_path/"clarinet.mid"
    _method_export_target_midi({"source_path":str(source),"path":str(path)})
    notes=list(converter.parse(path,quantizePost=False).recurse().notes)
    assert len(notes)==1 and notes[0].pitch.midi==70
    assert notes[0].quarterLength==2


def test_volta_original_kept_and_target_tagged(tmp_path):
    score=score_fixture();part=score.parts[0]
    part.append(spanner.RepeatBracket(part.measure(2),number=1))
    source=tmp_path/"volta.musicxml";score.write("musicxml",fp=source)
    assert parse_musicxml(str(source)).metadata["complex_repeats"]=="true"


def test_source_first_and_second_endings(tmp_path):
    score=stream.Score();part=stream.Part();score.append(part)
    for i,pitch in enumerate(["C5","D5","E5"],1):
        m=stream.Measure(number=i)
        if i==1:m.append(meter.TimeSignature("4/4"))
        m.append(note.Note(pitch,quarterLength=4));part.append(m)
    part.measure(1).leftBarline=bar.Repeat(direction="start")
    part.measure(2).rightBarline=bar.Repeat(direction="end",times=2)
    part.append(spanner.RepeatBracket(part.measure(2),number=1))
    part.append(spanner.RepeatBracket(part.measure(3),number=2))
    source=tmp_path/"endings.musicxml";score.write("musicxml",fp=source)
    output=tmp_path/"endings.mid"
    _method_export_target_midi({"source_path":str(source),"path":str(output),"expand_repeats":True})
    assert [n.pitch.midi for n in converter.parse(output,quantizePost=False).recurse().notes]==[72,74,72,76]


def test_expression_preparation_does_not_mutate():
    score=score_fixture()
    before=[n.volume.velocity for n in score.recurse().notes]
    prepared=prepare_midi(score,expression=True)
    assert [n.volume.velocity for n in score.recurse().notes]==before
    assert prepared is not score


def test_invalid_source_reports_error(tmp_path):
    with pytest.raises(Exception):
        _method_export_target_midi({"source_path":str(tmp_path/"missing.musicxml"),"path":str(tmp_path/"out.mid")})
    assert not (tmp_path/"out.mid").exists()


def test_midi_round_trip_does_not_transpose_gm_clarinet_twice(tmp_path):
    score=stream.Score();part=stream.Part();score.append(part)
    part.insert(0,instrument.Clarinet());part.append(note.Note("C5"))
    score.atSoundingPitch=True;part.atSoundingPitch=True
    source=tmp_path/"sounding.mid";score.write("midi",fp=source)
    target=tmp_path/"roundtrip.mid"
    _method_export_target_midi({"source_path":str(source),"path":str(target)})
    assert [n.pitch.midi for n in converter.parse(target).recurse().notes]==[72]
    assert parse_musicxml(str(source)).parts[0].measures[0].voices[1].events[0].pitch.midi_number==72


def test_failed_writer_preserves_existing_destination(monkeypatch,tmp_path):
    destination=tmp_path/"existing.mid";destination.write_bytes(b"existing user export")
    def fail(self,fmt,fp):
        Path(fp).write_bytes(b"partial")
        raise OSError("simulated disk failure")
    monkeypatch.setattr(stream.Score,"write",fail)
    with pytest.raises(OSError):export_midi(score_fixture(),str(destination))
    assert destination.read_bytes()==b"existing user export"
    assert list(tmp_path.iterdir())==[destination]


@pytest.mark.parametrize("options",[{"expression":"false"},{"expand_repeats":1}])
def test_reject_ambiguous_options(options,tmp_path):
    with pytest.raises(ValueError):export_midi(score_fixture(),str(tmp_path/"invalid.mid"),**options)


def test_download_expression_matches_playback_and_complex_target_is_explicit(monkeypatch,tmp_path):
    import base64
    from types import SimpleNamespace
    from core import server
    source=tmp_path/"expression.musicxml";score_fixture().write("musicxml",fp=source)
    target=parse_musicxml(str(source))
    monkeypatch.setattr(server,"_session",lambda params:SimpleNamespace(current_arrangement=SimpleNamespace(target_score=target)))
    preview=server._method_to_midi({})
    path=tmp_path/"preview.mid";path.write_bytes(base64.b64decode(preview["midi_base64"]))
    downloaded=tmp_path/"download.mid"
    server._method_export_target_midi({"path":str(downloaded),"expression":True})
    def notes(file):
        return [(n.offset,n.quarterLength,tuple(p.midi for p in n.pitches),n.volume.velocity) for n in converter.parse(file,quantizePost=False).recurse().notes]
    assert notes(path)==notes(downloaded)
    target.metadata["complex_repeats"]="true"
    with pytest.raises(ValueError,match="跳躍"):
        server._method_export_target_midi({"path":str(downloaded),"expand_repeats":True})
