import json
from pathlib import Path
root=Path('docs/repeated-position-20261028');results={}
rows=json.loads((root/'holdout.json').read_text());pairs={}
for r in rows:pairs.setdefault((r['a4'],r['midi'],r['beat'],r['kind']),{})[r['name']]=r
new=[];lag=[]
for key,p in pairs.items():
 b,c=p['base'],p['candidate']
 if set(c['missing'])-set(b['missing']) or set(c['extra'])-set(b['extra']) or c['duplicate']>b['duplicate']:new.append({'case':key,'base':{k:b[k] for k in ['found','missing','extra','duplicate']},'candidate':{k:c[k] for k in ['found','missing','extra','duplicate']}})
 for e in c['events']:
  old=next((x for x in b['events'] if x['index']==e['index']),None)
  if old and e['confirmedAt']-old['confirmedAt']>.020001:lag.append({'case':key,'index':e['index'],'extraMs':(e['confirmedAt']-old['confirmedAt'])*1000})
for variant in ['base','candidate']:
 rr=[r for r in rows if r['name']==variant];results[variant]={'cases':len(rr),'expected':sum(len(r['expected']) for r in rr),'miss':sum(len(r['missing']) for r in rr),'extra':sum(len(r['extra']) for r in rr),'dup':sum(r['duplicate'] for r in rr),'exactCases':sum(r['found']==r['expected'] for r in rr)}
results.update(newFailures=new,latencyRegressions=lag,decision='REJECT' if new or lag else 'eligible for further regression; not accepted yet')
(root/'holdout-summary.json').write_text(json.dumps(results,indent=2));print(json.dumps(results,indent=2))
