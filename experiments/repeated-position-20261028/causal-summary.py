import json,pathlib
root=pathlib.Path('docs/repeated-position-20261028/causal');rows=[]
keys=['confirmed','unconfirmed','duplicateOccurrences','soundedUnique','unsounded','evaluatedFrames','p50QuarterError','p95QuarterError','withinQuarter25','atLeastOneBarErrorFrames','confirmationDelayP95','reentry16']
for p in sorted(root.glob('*-old.json')):
 q=p.with_name(p.name.replace('-old.json','-next.json'))
 if not q.exists():continue
 a=json.loads(p.read_text());b=json.loads(q.read_text())
 if 'result'in a:
  a=a['result'];b=b['result'];rows.append({'case':p.name[:-9],'baseline':{k:a.get(k)for k in keys},'candidate':{k:b.get(k)for k in keys},'different':[k for k in keys if a.get(k)!=b.get(k)]})
 else:
  keys2=['falseFutureAttacks','onsets'];a={k:[{n:v for n,v in e.items() if n!='id'} for e in a.get(k,[])] for k in keys2};b={k:[{n:v for n,v in e.items() if n!='id'} for e in b.get(k,[])] for k in keys2};rows.append({'case':p.name[:-9],'baseline':{k:a.get(k)for k in keys2},'candidate':{k:b.get(k)for k in keys2},'different':[k for k in keys2 if a.get(k)!=b.get(k)]})
pathlib.Path('docs/repeated-position-20261028/causal-summary.json').write_text(json.dumps(rows,indent=2));print(len(rows),'paired cases; differing:',[(r['case'],r['different'])for r in rows if r['different']])
