"""Read-only diagnosis of frozen reports; no fitting or audio changes."""
from pathlib import Path
import json
ROOT=Path(__file__).resolve().parents[2]
D=ROOT/'docs/sequence-timing-20261025'
A=json.loads((ROOT/'docs/final-accompaniment-20261025/reviewed-event-comparison-current.json').read_text())
R=json.loads((ROOT/'docs/final-accompaniment-20261025/natural-initial-tempo-ui.json').read_text())['results'][0]['report']
origin=R['offset']-R['audioStartTime']
rows=[]
for a in A['events']:
 e=next(e for e in R['events'] if e['index']==a['index'])
 entry=e['onset']+origin;confirmation=e['available']+origin
 voices=[v for v in R['outputTimeline'] if v['id'].split('@')[0].endswith(f',0,{a["index"]},null]')]
 delta=entry-a['onsetMax'] if entry>a['onsetMax'] else entry-a['onsetMin'] if entry<a['onsetMin'] else 0
 rows.append({'index':a['index'],'midi':a['midi'],'referenceQuarter':a['index']*.5,'reviewInterval':[a['onsetMin'],a['onsetMax']],'intervalWidthMs':round((a['onsetMax']-a['onsetMin'])*1000,3),'beamEntrySourceSeconds':entry,'outsideIntervalSignedMs':round(delta*1000,3),'entryIsPreset':a['index']==0,'confirmationSourceSeconds':confirmation,'confirmationAfterEntryMs':round((confirmation-entry)*1000,3),'confirmationAfterReviewedOnsetRangeMs':[round((confirmation-a['onsetMax'])*1000,3),round((confirmation-a['onsetMin'])*1000,3)],'scheduleVersions':[{'onSourceSeconds':v['on']+origin,'offSourceSeconds':v['off']+origin,'cancelSourceSeconds':v.get('cancelledAt',v['off'])+origin,'survivedToStart':v.get('cancelledAt',v['off'])>v['on']} for v in voices]})
lo=max(x['beamEntrySourceSeconds']-x['reviewInterval'][1] for x in rows[1:]);hi=min(x['beamEntrySourceSeconds']-x['reviewInterval'][0] for x in rows[1:])
result={'clockConversion':'source seconds = session seconds + offset - audioStartTime','windowMs':4096/48,'halfWindowMs':2048/48,'hopMs':20,'rows':rows,'posthocOffsetFeasibleRangeMs':[lo*1000,hi*1000],'posthocOffsetWarning':'not an estimator or validated correction; intersects only at rounded annotation boundary; first event is preset and excluded','micDecision':'no-go for exposing this candidate live: quality and frame contract gates unresolved; no physical input/output called'}
(D/'diagnosis.json').write_text(json.dumps(result,indent=2))
for x in rows:print(x['index'],x['outsideIntervalSignedMs'],x['intervalWidthMs'],x['confirmationAfterEntryMs'],x['confirmationAfterReviewedOnsetRangeMs'],x['scheduleVersions'])
print('offset interval ms',lo*1000,hi*1000)
