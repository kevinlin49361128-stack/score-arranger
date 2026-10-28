from pathlib import Path
import json,csv,hashlib
D=Path(__file__).resolve().parents[2]/'docs/phase-clock-20261026/development'
specs=json.loads((D/'manifest.json').read_text())['specs'];rows=[]
def quantile(v,q):
 v=sorted(v);return v[min(len(v)-1,int(len(v)*q))] if v else None
for spec in specs:
 source=D/(spec['id']+'.json');source=source if source.exists() else D.parent/'development-tail'/(spec['id']+'.json');d=json.loads(source.read_text());r=d['result'];truth=d['truth'];valid=[v for v in r['voices'] if min(v['off'],v.get('cancelledAt',1e9))>v['on']];onsets=[]
 for v in valid:
  index=int(v['id'].split(':an')[1]);delta=v['on']-.3-truth[index]['start'];onsets.append({'index':index,'onSourceSeconds':v['on']-.3,'truthSeconds':truth[index]['start'],'errorSeconds':delta,'survivingSeconds':min(v['off'],v.get('cancelledAt',1e9))-v['on']})
 bpmRange=[min(spec['bpm']),max(spec['bpm'])] if not spec.get('continuous') else [120*(1-spec['continuous']['amplitude']),120*(1+spec['continuous']['amplitude'])]
 row={'case':spec['id'],'bpmMin':bpmRange[0],'bpmMax':bpmRange[1],'seconds':r['inputSeconds'],'p50QuarterError':r['p50QuarterError'],'p95QuarterError':r['p95QuarterError'],'withinQuarter25Percent':100*r['withinQuarter25'],'confirmed':r['confirmed'],'unconfirmed':r['unconfirmed'],'unsounded':r['unsounded'],'duplicateOccurrences':r['duplicateOccurrences'],'stop':r['terminal'],'p95TrackingQuarterError':r['p95TrackingQuarterError'],'reentryConfirmationMs':None if r['reentry16'] is None else r['reentry16']*1000,'scheduledOnsetP50AbsMs':quantile([abs(e['errorSeconds'])*1000 for e in onsets],.5),'scheduledOnsetP95AbsMs':quantile([abs(e['errorSeconds'])*1000 for e in onsets],.95),'scheduledOutside125ms':sum(abs(e['errorSeconds'])>.125 for e in onsets),'scheduledDenominator':len(onsets),'onsetEvents':onsets,'computeP95Ms':r['computeP95Ms'],'positionDenominator':r['evaluatedFrames'],'firstLargeError':r['firstLargeError']}
 rows.append(row)
(D/'summary.json').write_text(json.dumps({'tuned':False,'units':'quarter-note beats; tolerance0.25quarter; scheduler tolerance125ms','warning':'post-hold positions included; stopped clock error is not evidence of an active wrong-bar jump. Scheduled onset != confirmation != acoustic onset. Synthetic not natural.','cases':rows},indent=2))
with (D/'summary.csv').open('w') as f:
 fields=[k for k in rows[0] if k not in ['stop','onsetEvents','firstLargeError']];w=csv.DictWriter(f,fieldnames=fields);w.writeheader();w.writerows({k:v for k,v in r.items() if k in fields} for r in rows)
for r in rows:print(r['case'],'position',round(r['p50QuarterError'],3),round(r['p95QuarterError'],3),round(r['withinQuarter25Percent'],1),'unconfirmed/unsounded',r['unconfirmed'],r['unsounded'],'bad onsets',r['scheduledOutside125ms'],'p95 onset ms',round(r['scheduledOnsetP95AbsMs'],2))
print('pause16',rows[5]['onsetEvents'][16])
