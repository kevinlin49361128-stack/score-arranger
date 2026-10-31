import json
from pathlib import Path
D=Path('docs/phase-ambiguity-20261028')
def quantile(xs,q):
 xs=sorted(xs)
 return xs[min(len(xs)-1,int(len(xs)*q))] if xs else None
rows=[]
for file in sorted(D.glob('*-old.json')):
 if file.name.startswith(('negative-','pair-')): continue
 pair={}
 for variant in ['old','next']:
  data=json.loads(Path(str(file).replace('-old.json',f'-{variant}.json')).read_text())
  r=data['result']; truth=data['truth']; sounded=[]; identities=[]
  for v in r['voices']:
   if min(v['off'],v.get('cancelledAt',float('inf')))<=v['on']:continue
   index=int(v['id'].split(':')[1][2:]);identities.append(index)
   sounded.append(1000*(v['on']-.3-truth[index]['start']))
  states=r['positions']; evals=[x for x in states if x['time']<truth[-1]['end']]
  # Contiguous error > .25 is a tolerance excursion, not necessarily loss of lock.
  excursions=[];start=None
  for x in evals:
   if x['error']>.25:
    if start is None:start=x['time']
   elif start is not None:excursions.append(x['time']-start);start=None
  if start is not None:excursions.append(evals[-1]['time']-start)
  pair[variant]={k:r[k] for k in ['confirmed','unconfirmed','unsounded','soundedUnique','duplicateOccurrences','evaluatedFrames','p50QuarterError','p95QuarterError','withinQuarter25','atLeastOneBarErrorFrames','trackingFraction','terminal','reentry16']}
  pair[variant].update(onsetP50AbsMs=quantile([abs(x) for x in sounded],.5),onsetP95AbsMs=quantile([abs(x) for x in sounded],.95),onsetEarlyOver125=sum(x< -125 for x in sounded),onsetOutside125=sum(abs(x)>125 for x in sounded),soundedDenominator=len(sounded),wrongJump4=sum(abs(b['q']-a['q'])>=4 for a,b in zip(evals,evals[1:])),maxToleranceExcursionSeconds=max(excursions,default=0),recoveringFrames=sum(x['status']=='recovering' for x in evals))
 rows.append({'id':data['spec']['id'],**pair})
(D/'summary.json').write_text(json.dumps(rows,indent=2))
for row in rows:
 a,b=row['old'],row['next'];print(row['id'], 'P95',round(a['p95QuarterError'],4),round(b['p95QuarterError'],4),'missing',a['unsounded'],b['unsounded'],'onset95',round(a['onsetP95AbsMs'],2),round(b['onsetP95AbsMs'],2),'recoveryFrames',a['recoveringFrames'],b['recoveringFrames'])
