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
