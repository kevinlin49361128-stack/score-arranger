import json
from pathlib import Path
D=Path('docs/staccato-recovery-20261028/tempo')
rows=json.loads((D/'summary.json').read_text())
regressions=[]
for row in rows:
 a,b=row['old'],row['next']
 for key in ['unconfirmed','unsounded','duplicateOccurrences','atLeastOneBarErrorFrames','wrongJump4','onsetOutside125']:
  if b[key]>a[key]:regressions.append({'id':row['id'],'metric':key,'old':a[key],'next':b[key]})
 for key in ['p95QuarterError','onsetP95AbsMs']:
  if b[key]>a[key]+1e-8:regressions.append({'id':row['id'],'metric':key,'old':a[key],'next':b[key]})
neg=[]
for file in sorted((D.parent/'negative').glob('*-old.json')):
 a=json.loads(file.read_text());b=json.loads(Path(str(file).replace('-old.json','-next.json')).read_text())
 entry={'id':a['case'],'oldFalse':len(a['falseFutureAttacks']),'nextFalse':len(b['falseFutureAttacks']),'oldOnsets':len(a['onsets']),'nextOnsets':len(b['onsets']),'oldEvents':len(a['events']),'nextEvents':len(b['events'])}
 neg.append(entry)
 if entry['nextFalse']>entry['oldFalse']:regressions.append(entry)
(D/'comparison.json').write_text(json.dumps({'regressions':regressions,'negative':neg},indent=2))
print(json.dumps({'regressions':regressions,'negative':neg},indent=2))
