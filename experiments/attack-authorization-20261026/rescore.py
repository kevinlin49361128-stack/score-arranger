"""Correct scoring only; does not rerun/retune driver. Preserve initial raw JSON."""
import json,math,bisect
from pathlib import Path
D=Path('docs/attack-authorization-20261026')
def quantile(xs,p):
 return sorted(xs)[min(len(xs)-1,math.floor(len(xs)*p))] if xs else None
def truth(name):
 if name.startswith('continuous'):
  amp=.1 if name=='continuous10' else .25;period=8 if amp==.1 else 4
  t=0;curves=[]
  for i in range(64):
   c=[t]
   for k in range(100):c.append(c[-1]+.01*60/(120*(1+amp*math.sin(2*math.pi*(i+(k+.5)/100)/period))))
   curves.append(c);t=c[-1]
  return curves
 return None
for path in sorted(D.glob('*-*.json')):
 if path.stem.startswith('scored-') or path.stem not in ['baseline-development','baseline-regression','candidate-development','candidate-regression']:continue
 rows=json.loads(path.read_text())
 for row in rows:
  curve=truth(row['id'])
  for p in row['positions']:
   if row['id'] in ('abruptStop','midnoteSubdivisionStop'):p['expected']=p['t']*2
   if curve:
    i=min(63,max(0,bisect.bisect_right([c[0] for c in curve],p['t'])-1));c=curve[i];k=min(99,max(0,bisect.bisect_right(c,p['t'])-1))
    p['expected']=i+(k+(p['t']-c[k])/(c[k+1]-c[k]))/100
   p['error']=abs(p['q']-p['expected'])
  e=[p['error'] for p in row['positions']];row['positionP50']=quantile(e,.5);row['positionP95']=quantile(e,.95);row['withinQuarter']=sum(x<=.25 for x in e);row['correctTracking']=sum(p['status']=='tracking' and p['error']<=.25 for p in row['positions']);row['wrongBarFrames']=sum(x>=4 for x in e)
  longest=streak=0
  for x in e:streak=streak+.01 if x>.25 else 0;longest=max(longest,streak)
  row['longestOutsideQuarterSeconds']=longest;row['scoringVersion']=2
 (D/('scored-'+path.name)).write_text(json.dumps(rows))
