from __future__ import annotations
from pathlib import Path
import json
import numpy as np
ROOT=Path(__file__).resolve().parents[2];BASE=Path(__file__).parent;D=ROOT/'docs/sequence-follow-20261025'
manifest=json.loads((ROOT/'experiments/pitch-model-20261025/artifacts/fixtures/manifest.json').read_text())
reports=[]
for name in ['bach-mov2','bach-mov6']:
 item=next(f for f in manifest if f['name']==name);labels=json.loads((ROOT/item['estimatedLabels']).read_text())['notes'];trace=json.loads((BASE/'artifacts/v5'/f'{name}.json').read_text())['trace'];points=[]
 for sec in range(1,int(item['seconds'])):
  label=next((l for l in labels if l['start']<=sec<l['end']),None);state=next((s for s in trace if s['time']>=sec),None)
  if label and state:
   note=item['notes'][state['index']];points.append({'time':sec,'index':state['index'],'predictedMeasure':note.get('measure'),'estimatedMeasure':label['measure'],'measureDifference':abs(int(note.get('measure',0))-label['measure']),'scorePitches':note['pitches'],'estimatedPitch':label['midi'],'confidence':state['confidence']})
 limit=min((l['start'] for l in labels if name=='bach-mov6' and l['measure']>7),default=item['seconds'])
 valid=[p for p in points if p['time']<limit]
 reports.append({'referenceCoverageEndsEstimatedSeconds':limit,'withinReferenceEstimatedMeanMeasureDifference':float(np.mean([p['measureDifference'] for p in valid])),'withinReferencePoints':len(valid),'fixture':name,'NOT_GROUND_TRUTH':True,'points':points,'estimatedMeanMeasureDifference':float(np.mean([p['measureDifference'] for p in points]))})
(D/'natural-diagnostics-v5.json').write_text(json.dumps(reports,indent=2))
# Apply a common window/confirmation rule to old baseline anchor observations.
results=[]
for item in manifest:
 if item['kind']!='rendered_known_score':continue
 old=json.loads((ROOT/'docs/crepe-comparison-20261025/replay-seeded'/f"pitchy-{item['name']}.json").read_text());seen=set();events=[];errors=[]
 for state in old['trace']:
  t=state['time']
  if t<4096/48000:continue
  note=next((n for n in item['notes'] if n['onset']<=t<n['end']),None)
  if note:errors.append(abs(state['quarter']-(note['quarter']+(t-note['onset'])/(note['end']-note['onset']))))
  index=state['anchorQuarter']
  if state['status']=='tracking' and int(index)==index and index not in seen:
   seen.add(index);events.append({'index':int(index),'available':t,'estimatedOnset':state['anchorTime']})
 matched=[];false=[]
 for ev in events:
  n=item['notes'][ev['index']]
  (matched if n['performed'] and n['onset']<=ev['available']<=n['end']+.15 else false).append(ev)
 performed=sum(n['performed'] for n in item['notes']);onset=[abs(ev['estimatedOnset']-item['notes'][ev['index']]['onset']) for ev in matched]
 results.append({'fixture':item['name'],'performed':performed,'confirmedCorrectIndex':len(matched),'unconfirmed':performed-len(matched),'falseConfirmations':len(false),'positionP95AllFrames':float(np.percentile(errors,95)),'onsetP95Seconds':float(np.percentile(onset,95))})
(D/'baseline-common-metrics-v5.json').write_text(json.dumps(results,indent=2))
print(json.dumps({'naturalEstimatedDiagnostics':[{k:v for k,v in r.items() if k!='points'} for r in reports],'baseline':results},indent=2))
