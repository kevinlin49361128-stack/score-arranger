from __future__ import annotations
import json,re,hashlib,xml.etree.ElementTree as ET
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];D=ROOT/'docs/sequence-shadow-20261025'
source=ROOT/'test-data/real-classical-20261023/violin-mov6.musicxml';doc=ET.parse(source).getroot();measures=doc.findall('part/measure');data=json.loads((D/'natural-reference.json').read_text());route=[int(x)-1 for x in data['route'].split(',')];expected=[];divisions=1
by_measure=[]
for measure in measures:
 value=measure.findtext('attributes/divisions');divisions=int(value) if value else divisions;events=[]
 for note in measure.findall('note'):
  pitch=note.find('pitch');midi=(int(pitch.findtext('octave'))+1)*12+{'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}[pitch.findtext('step')]+int(pitch.findtext('alter','0'));events.append((midi,int(note.findtext('duration'))/divisions))
 by_measure.append(events)
for index in route:expected.extend(by_measure[index])
actual=[(n['pitches'][0],n['duration']) for n in data['reference']['solo']];assert expected==actual
marks=[{'sourceIndex':i+1,'label':m.get('number'),'endings':[e.attrib for e in m.findall('.//ending')],'repeats':[e.attrib for e in m.findall('.//repeat')]} for i,m in enumerate(measures) if m.findall('.//ending') or m.findall('.//repeat')]
review={'sourceSha256':hashlib.sha256(source.read_bytes()).hexdigest(),'sourceMeasures':len(measures),'expandedMeasures':len(route),'expandedQuarterDuration':data['reference']['duration'],'notesPitchDurationMatched':len(actual),'notesDenominator':len(expected),'marks':marks,'routeSourceLabels':[measures[i].get('number') for i in route],'accompaniment':'mirrored solo used only to exercise shadow scheduler; not original accompaniment','audioTimingGroundTruth':False}
(D/'reference-review.json').write_text(json.dumps(review,indent=2))
u=json.loads((D/'natural-ui-v2.json').read_text())['results'][0]['report'];labels=json.loads((ROOT/'test-data/real-classical-20261023/follow-mov6.json').read_text())['notes'];points=[]
for second in range(3,20):
 label=next((n for n in labels if n['start']<=second<n['end']),None);state=next((x['state'] for x in u['trace'] if x['time']+u['offset']-.3>=second),None)
 if not label or not state:continue
 note=next((n for n in data['reference']['solo'] if n['quarter']<=state['quarter']<n['quarter']+n['duration']),None)
 if not note:continue
 index=int(note['measure'].split()[0])-1;source_label=measures[route[index]].get('number');original=int(re.match(r'\d+',source_label).group());points.append({'sourceSeconds':second,'expandedMeasure':index+1,'sourceMeasure':source_label,'estimatedSourceMeasure':label['measure'],'difference':abs(original-label['measure']),'state':state['status']})
(D/'natural-diagnostics.json').write_text(json.dumps({'NOT_GROUND_TRUTH':True,'points':points,'meanEstimatedMeasureDifference':sum(p['difference'] for p in points)/len(points)},indent=2))
print(review['notesPitchDurationMatched'], 'source notes verified; diagnostic points',len(points))
