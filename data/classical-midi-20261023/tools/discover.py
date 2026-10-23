from pathlib import Path
import subprocess,re,html,json,urllib.parse,concurrent.futures
ROOT=Path(__file__).resolve().parents[1]
BASE='https://www.mutopiaproject.org/'
def fetch(url):
 r=subprocess.run(['curl','-fsSL','--max-time','35',url],capture_output=True)
 if r.returncode: raise RuntimeError(r.stderr.decode())
 return r.stdout
queries=[(c,i) for c in ['BachJS','MozartWA','HaydnFJ','HandelGF','VivaldiA'] for i in ['Violin','Viola','Cello','String Quartet','Piano']]
def job(q):
 c,i=q;u=BASE+'cgibin/make-table.cgi?'+urllib.parse.urlencode({'Composer':c,'Instrument':i})
 b=fetch(u);(ROOT/'evidence'/f'listing-{c}-{i.replace(" ","_")}.html').write_bytes(b)
 out=[]
 for block in re.findall(r'<table class="table-bordered result-table">(.*?)</table>',b.decode(),re.S):
  cells=[html.unescape(re.sub('<[^>]+>','',x)).strip() for x in re.findall(r'<td[^>]*>(.*?)</td>',block,re.S)]
  mids=re.findall(r'href="([^"]+\.mid)"',block)
  info=re.search(r'href="(piece-info.cgi\?id=\d+)"',block)
  if mids and info: out.append(dict(composer=c,title=cells[0],catalogue=cells[2],collection=cells[3],instrumentation_source=cells[4],license=cells[9],source_url=BASE+'cgibin/'+info[1],midi_url=mids[0],listing_url=u))
 return out
allrows=[]
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
 for q,r in zip(queries,ex.map(job,queries)):
  print(q,len(r));allrows.extend(r)
rows=list({r['midi_url']:r for r in allrows}.values())
(ROOT/'candidates.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2))
print('unique',len(rows))
