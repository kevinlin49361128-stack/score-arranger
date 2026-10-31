import json,pathlib,statistics
p=pathlib.Path('docs/authorization-20261028/joint-holdout.json');r=json.loads(p.read_text());out={}
for name in sorted(set(x['name']for x in r)):
 a=[x for x in r if x['name']==name];v=sorted(z for x in a for z in x['confirmationLag']);out[name]={'cases':len(a),'missed':sum(x['missed']for x in a),'duplicate':sum(x['duplicate']for x in a),'early':sum(x['early']for x in a),'events':len(v),'p50':statistics.median(v),'p95':v[int(len(v)*.95)],'max':max(v)}
reg=[]
for i in range(0,len(r),3):
 a,b=r[i:i+2]
 if a['midi']!=79:continue
 d=dict(zip(a['found'],a['confirmationLag']));e=dict(zip(b['found'],b['confirmationLag']));reg.extend([{'a4':a['a4'],'bpm':a['bpm'],'kind':a['kind'],'delta':e[k]-d[k]}for k in d.keys()&e.keys()if e[k]-d[k]>.02000001])
out['highRegressions']=reg
pathlib.Path('docs/authorization-20261028/summary.json').write_text(json.dumps(out,indent=2));print(json.dumps(out,indent=2))
