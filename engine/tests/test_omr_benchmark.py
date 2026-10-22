import json
from music21 import stream,note
from core.omr.benchmark import compare,run

def test_exact_events_detect_wrong_pitch_and_duration(tmp_path):
    files=[]
    for name,pitch,duration in [("truth","C5",1),("pitch","D5",1),("duration","C5",2)]:
        s=stream.Score();p=stream.Part();p.partName="Violin";s.append(p);p.append(note.Note(pitch,quarterLength=duration))
        path=tmp_path/f"{name}.musicxml";s.write("musicxml",fp=path);files.append(str(path))
    assert compare(files[0],files[0])["exact_event_f1"]==1
    for path in files[1:]:assert compare(files[0],path)["missing_or_changed"]==1

def test_no_ground_truth_is_not_a_perfect_score(tmp_path):
    path=tmp_path/"manifest.json";path.write_text(json.dumps({"pages":[{"id":"page-1"}]}))
    assert run(path)["results"][0]["state"]=="awaiting_reviewed_ground_truth"


def test_offset_free_f1_separates_timing_shift_from_wrong_notes(tmp_path):
    def write(name, lead_rest):
        s = stream.Score(); p = stream.Part(); p.partName = "Violin"; s.append(p)
        if lead_rest:
            p.append(note.Rest(quarterLength=lead_rest))
        for pitch in ("C5", "D5", "E5"):
            p.append(note.Note(pitch, quarterLength=1))
        path = tmp_path / f"{name}.musicxml"; s.write("musicxml", fp=path)
        return str(path)

    shifted = compare(write("truth", 0), write("shifted", 1))
    assert shifted["exact_event_f1"] == 0
    assert shifted["offset_free_f1"] == 1


def test_match_parts_by_index_ignores_part_names(tmp_path):
    def write(name, part_name):
        s = stream.Score(); p = stream.Part(); p.partName = part_name; s.append(p)
        p.append(note.Note("C5", quarterLength=1))
        path = tmp_path / f"{name}.musicxml"; s.write("musicxml", fp=path)
        return str(path)

    a, b = write("a", "Soprano"), write("b", "S.")
    assert compare(a, b)["exact_event_f1"] == 0
    assert compare(a, b, by_index=True)["exact_event_f1"] == 1
