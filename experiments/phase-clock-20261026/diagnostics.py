from pathlib import Path
import json,hashlib
D=Path(__file__).resolve().parents[2]/'docs/phase-clock-20261026'
def pct(a,q):
 a=sorted(a);return a[min(len(a)-1,int(len(a)*q))] if a else None
rows=[]
for group in ['development','previous-held','holdout']:
 for meta in json.loads((D/group/'summary.json').read_text())['cases']:
  path=D/group/(meta['case']+'.json');path=path if path.exists() else D/'development-tail'/path.name
  data=json.loads(path.read_text());r=data['result'];truth=data['truth'];frames=[f for f in r['positions'] if f['time']<truth[-1]['end']];events=r['events'][1:]
  entry=[1000*(e['sourceEntry']-truth[e['index']]['start']) for e in events];confirm=[1000*e['confirmationDelay'] for e in events];wait=[1000*(e['sourceConfirmed']-e['sourceEntry']) for e in events]
  starts=meta['onsetEvents'];later=[1000*(x['onSourceSeconds']-next(e['sourceConfirmed'] for e in r['events'] if e['index']==x['index'])) for x in starts];errors=[abs(x['errorSeconds'])*1000 for x in starts]
  track=[f for f in frames if f['status']=='tracking'];good=[f for f in track if f['error']<=.25];spans=[];begin=None
  for f in frames:
   if f['error']>.25 and begin is None:begin=f['time']
   if f['error']<=.25 and begin is not None:spans.append(f['time']-begin);begin=None
  if begin is not None:spans.append(frames[-1]['time']-begin)
  row={'group':group,'case':meta['case'],'allFrames':len(frames),'trackingFrames':len(track),'trackingAndWithinTolerance':len(good),'effectiveTrackingCoverage':len(good)/len(frames),'fullPositionP50':r['p50QuarterError'],'fullPositionP95':r['p95QuarterError'],'fullPositionWithinTolerance':r['withinQuarter25'],'errorAtLeast4QuarterFrames':sum(f['error']>=4 for f in frames),'jumpsAtLeast4Quarter':sum(abs(b['q']-a['q'])>=4 for a,b in zip(frames,frames[1:])),'maxOutOfToleranceSeconds':max(spans,default=0),'unconfirmed':r['unconfirmed'],'unsounded':r['unsounded'],'duplicateOccurrences':r['duplicateOccurrences'],'wrongConfirmedInterval':sum(not(truth[e['index']]['start']<=e['sourceConfirmed']<=truth[e['index']]['end']) for e in r['events']),'earlyBeyond125ms':sum(x['errorSeconds']<-.125 for x in starts),'lateBeyond125ms':sum(x['errorSeconds']>.125 for x in starts),'sourceEventCount':64,'positionGate':r['p95QuarterError']<=.25,'outputTimingGate':pct(errors,.95)<=125,'onsetAbsMs':{str(q):pct(errors,q) for q in [.5,.95,1]},'latencyDecompositionMs':{name:{str(q):pct(values,q) for q in [.5,.95,1]} for name,values in [('entryMinusTruth',entry),('confirmationMinusTruth',confirm),('confirmationAfterEntry',wait),('outputAfterConfirmation',later)]}}
  rows.append(row)
(D/'diagnostics.json').write_text(json.dumps(rows,indent=2))
for r in rows:print(r['case'],r['trackingAndWithinTolerance'],r['allFrames'],r['onsetAbsMs'])
