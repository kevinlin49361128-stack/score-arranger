"""Read-only comparison of existing OMR raw XML, fresh in-memory IR, and final MIDI."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import zipfile
import xml.etree.ElementTree as ET
from music21 import converter
from core.parser import parse_stream
from core.ir import NoteEvent, ChordEvent

root = Path(__file__).resolve().parents[2]
base = root / 'test-data/real-classical-20261023'
raw_path = base / 'violin-first4-omr/violin-first4.mxl'
midi_path = base / 'violin-first4-omr.mid'
with zipfile.ZipFile(raw_path) as archive:
    xml = archive.read(next(n for n in archive.namelist() if n.endswith('.xml') and not n.startswith('META-INF'))).decode()
doc = ET.fromstring(xml)
raw = [{'id':p.get('id'), 'measures':[{'number':m.get('number'), 'pitched_notes':len(m.findall('./note/pitch'))} for m in p.findall('measure')]} for p in doc.findall('part')]
score = parse_stream(converter.parseData(xml, format='musicxml'))
ir = []
for part in score.parts:
    rows=[]
    for measure in part.measures:
        notes=[]
        for voice in measure.voices.values():
            for event in voice.events:
                pitches=[event.pitch] if isinstance(event,NoteEvent) else event.pitches if isinstance(event,ChordEvent) else []
                notes.extend({'midi':p.midi_number,'onset':float(event.onset),'duration':float(event.duration)} for p in pitches)
        rows.append({'number':measure.number,'notes':notes})
    ir.append({'id':part.part_id,'name':part.name_display,'measures':rows})
js="const fs=require('fs');const {Midi}=require('@tonejs/midi');const m=new Midi(fs.readFileSync(process.argv[1]));console.log(JSON.stringify({ppq:m.header.ppq,tracks:m.tracks.map(t=>({name:t.name,notes:t.notes.map(n=>({midi:n.midi,quarter:n.ticks/m.header.ppq,duration:n.durationTicks/m.header.ppq}))}))}));"
midi=json.loads(subprocess.check_output(['node','-e',js,str(midi_path)],cwd=root,text=True))
report={'sources':{str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for p in [raw_path,midi_path]},'raw':raw,'ir':ir,'midi':midi,'conclusion':'Raw Audiveris XML already has two complementary-rest parts; fresh IR and existing MIDI retain this split. No name-based merge or product modification performed. This fixture is G clef, not a C-clef accuracy test.','correction_to_rehearsable_time':'not measured: no human correction session was timed'}
if Path(sys.argv[1]).exists():
    raise FileExistsError("Use a new report path; previous evidence is immutable")
Path(sys.argv[1]).write_text(json.dumps(report,ensure_ascii=False,indent=2))
print(json.dumps({'raw_parts':len(raw),'ir_parts':len(ir),'midi_tracks':len(midi['tracks']),'raw_pitched_notes':sum(m['pitched_notes'] for p in raw for m in p['measures']),'midi_notes':sum(len(t['notes']) for t in midi['tracks'])}))
