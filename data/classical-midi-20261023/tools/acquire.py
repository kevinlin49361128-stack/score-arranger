from pathlib import Path
import subprocess,json,re,hashlib,concurrent.futures
from inspect_midi import inspect
ROOT=Path(__file__).resolve().parents[1]
def fetch(url):
 r=subprocess.run(['curl','-fsSL','--max-time','40',url],capture_output=True)
 if r.returncode:raise RuntimeError(r.stderr.decode())
 return r.stdout
rows=json.loads((ROOT/'candidates.json').read_text())
chosen=[r for r in rows if r['instrumentation_source']=='for Violine' or ('1087' in r['catalogue'] and 'Guitar' not in r['instrumentation_source']) or r['instrumentation_source']=='for Cello' or 'String Quartet' in r['instrumentation_source']]
for c,num in [('HaydnFJ',3),('MozartWA',2),('HandelGF',1)]:chosen += [r for r in rows if r['composer']==c and 'Piano' in r['instrumentation_source']][:num]
assert len(chosen)<=50
# Inventory existing project MIDI, including generated build fixtures; skip dependencies and VCS.
existing=[]
for p in Path.cwd().rglob('*'):
 if p.suffix.lower() not in ['.mid','.midi'] or any(x in p.parts for x in ['node_modules','.venv','.git','classical-midi-20261023']):continue
 try:info=inspect(p);existing.append(dict(path=str(p.relative_to(Path.cwd())),**info))
 except Exception as e:existing.append(dict(path=str(p.relative_to(Path.cwd())),sha256=hashlib.sha256(p.read_bytes()).hexdigest(),error=str(e)))
(ROOT/'existing-inventory.json').write_text(json.dumps(existing,ensure_ascii=False,indent=2))
(ROOT/'evidence'/'mutopia-legal.html').write_bytes(fetch('https://www.mutopiaproject.org/legal.html'))
def job(r):
 ident=re.search(r'id=(\d+)',r['source_url'])[1];name=f"{r['composer']}-{ident}-{r['midi_url'].split('/')[-1]}";p=ROOT/'originals'/name
 b=fetch(r['source_url']);(ROOT/'evidence'/f'piece-{ident}.html').write_bytes(b)
 assert r['license'] in b.decode(),f'license mismatch {ident}'
 assert r['license']=='Public Domain' or r['license'].startswith('Creative Commons Attribution'),r['license']
 p.write_bytes(fetch(r['midi_url']));info=inspect(p)
 result=dict(r,relative_path='originals/'+name,checked_date='2026-10-23',origin='來源直接提供的 LilyPond 產生 MIDI；本批未轉檔',instrumentation_verified='未知；來源編制尚未逐音人工核對',part_separation_verified='未知；多軌不代表真實樂器分離',local_use=True,product_redistribution=True,noncommercial_only=False,license_conditions='Public Domain 標示；保留來源證據' if r['license']=='Public Domain' else '須署名及提供授權連結；ShareAlike 檔案的改作須同授權；產品封裝前逐檔履行條件',validation=info)
 result['duplicate_existing']=[x['path'] for x in existing if x['sha256']==info['sha256'] or x.get('note_fingerprint')==info['note_fingerprint']]
 # Save source .ly where direct, for attribution and sample score checks.
 ly=re.findall(rb'href="([^"]+\.ly)"',b)
 if ly:
  u=ly[0].decode();u='https://www.mutopiaproject.org/'+u.lstrip('../') if not u.startswith('http') else u
  try:
   source=fetch(u);(ROOT/'evidence'/f'piece-{ident}.ly').write_bytes(source);result['lilypond_source_url']=u
  except Exception as e:result['source_download_warning']=str(e)
 return result
results=[]
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
 for r in ex.map(job,chosen):results.append(r);print(r['relative_path'],r['validation']['valid'],len(r['duplicate_existing']),flush=True)
seen={}
for r in results:
 fp=r['validation']['note_fingerprint'];r['duplicate_new']=seen.get(fp);seen[fp]=r['relative_path']
(ROOT/'manifest.json').write_text(json.dumps(dict(schema_version=1,checked_date='2026-10-23',files=results),ensure_ascii=False,indent=2))
print('DONE',len(results))
