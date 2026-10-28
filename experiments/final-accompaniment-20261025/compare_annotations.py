from __future__ import annotations
import json,hashlib
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];D=ROOT/'docs/final-accompaniment-20261025';ann=json.loads((D/'annotation-review.json').read_text());r=json.loads((ROOT/'docs/sequence-shadow-20261025/natural-extension-ui.json').read_text())['results'][0]['report'];rows=[]
for a in ann['events']:
 event=next((e for e in r['events'] if e['index']==a['index']),None);onset=event['onset']+r['offset']-.3 if event else None;available=event['available']+r['offset']-.3 if event else None
 past=[t for t in r['trace'] if t['time']+r['offset']-.3<=a['stableTime']];snapshot=past[-1] if past else None;age=a['stableTime']-(snapshot['time']+r['offset']-.3) if snapshot else None
 state=snapshot['state'] if snapshot else None
 rows.append({**a,'estimatedOnset':onset,'confirmationAvailable':available,'distanceOutsideReviewedIntervalSeconds':max(a['onsetMin']-onset,onset-a['onsetMax'],0) if onset is not None else None,'pastSnapshotQuarter':state['quarter'] if state else None,'snapshotAgeSeconds':age,'expectedQuarterInterval':[a['index']*.5,(a['index']+1)*.5],'pastSnapshotIndexMatches':a['index']*.5<=state['quarter']<(a['index']+1)*.5 if state and age<=.12 else None})
report={'reviewHash':hashlib.sha256((D/'annotation-review.json').read_bytes()).hexdigest(),'denominator':9,'confirmed':sum(x['estimatedOnset'] is not None for x in rows),'withinReviewedOnsetInterval':sum(x['distanceOutsideReviewedIntervalSeconds']==0 for x in rows),'pastSnapshotIndexMatches':sum(x['pastSnapshotIndexMatches'] is True for x in rows),'positionWarning':'Past sampled UI trace only (~100ms), not frame-perfect position truth; snapshot age included.','truthWarning':ann['truthLevel'],'events':rows}
(D/'reviewed-event-comparison-final.json').write_text(json.dumps(report,indent=2));print({k:v for k,v in report.items() if k!='events'})
# Blank review template has no generated timing presented as truth.
reference=json.loads((ROOT/'docs/sequence-shadow-20261025/natural-reference.json').read_text())['reference'];notes=[n for n in reference['solo'] if n['quarter']<72]
(D/'human-review-16bars.json').write_text(json.dumps({'source':'existing Bach mov6 original audio; first16 expanded measures, about2.1s to second-ending finish','eventCount':len(notes),'onsetDefinition':'first audible arrival of the intended new pitch; bracket uncertain/legato attacks rather than force exact time','events':[{'eventId':n['id'],'measure':n['measure'],'quarter':n['quarter'],'midi':n['pitches'][0],'onsetMinSeconds':None,'onsetMaxSeconds':None,'played':None,'reviewer':None,'comment':''} for n in notes]},indent=2))
