from __future__ import annotations
import json,hashlib,wave
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[2];OUT=Path(__file__).parent/'artifacts'/'fixtures';OUT.mkdir(parents=True,exist_ok=False)
RATE=48000

def wav(name:str)->tuple[np.ndarray,int]:
 p=ROOT/'src/renderer/timbre/reference-audio'/f'LLVln_ArcoVib_{name}_p.wav'
 with wave.open(str(p)) as w:
  assert w.getsampwidth()==2
  return np.frombuffer(w.readframes(w.getnframes()),dtype='<i2').reshape(-1,w.getnchannels()).astype(np.float64)/32768,w.getframerate()

def causal_rate(x:np.ndarray,rate:int)->np.ndarray:
 # Sample-and-hold conversion, so not even the conversion reads future samples.
 indices=np.minimum(len(x)-1,np.floor(np.arange(round(len(x)*RATE/rate))*rate/RATE).astype(int));return x[indices]

items=[]
def save(name:str,pcm:np.ndarray,meta:dict)->None:
 file=OUT/f'{name}.f32';pcm.astype('<f4').tofile(file);items.append({'name':name,'file':str(file.relative_to(ROOT)),'sampleRate':RATE,'seconds':len(pcm)/RATE,'sha256':hashlib.sha256(file.read_bytes()).hexdigest(),**meta})
for pitch,midi in [('G3',55),('A4',69),('E5',76)]:
 data,sr=wav(pitch)
 for start in ([2,7] if pitch=='G3' else [7]):
  for channel in (['left','right','mean'] if pitch=='G3' else ['left']):
   mono=data[:,0] if channel=='left' else data[:,1] if channel=='right' else data.mean(axis=1)
   converted=causal_rate(mono,sr);segment=converted[start*RATE:(start+5)*RATE]
   save(f'{pitch}-{start}-{channel}',segment,{'kind':'real_isolated_note','nominalMidi':midi,'sourceOffset':start,'sourceRate':sr,'channel':channel,'truth':'source nominal filename pitch; no reviewed onset truth','holdout':start==7})
source,sr=wav('A4');mono=source.mean(axis=1);mono*=.1/np.sqrt(np.mean(mono[sr*3:sr*4]**2))
for variant in ['steady','slower','faster','pause','drop','pause-drop']:
 direction=-1 if variant=='slower' else 1 if variant=='faster' else 0
 onsets=[];end=0.;notes=[]
 for i in range(64):
  if 'pause' in variant and i==16:end+=2
  onsets.append(end);duration=60/(120+direction*i*.5);notes.append({'id':str(i),'sourceId':str(i),'occurrence':0,'measure':str(i//4+1),'quarter':i,'duration':1,'pitches':[[67,69,71,72,74,76,78][i%7]],'velocity':80,'onset':end,'end':end+duration,'performed':not('drop' in variant and i==31)});end+=duration
 pcm=np.zeros(int(np.ceil((end+.15)*RATE)),np.float64)
 for n in notes:
  if not n['performed']:continue
  duration=n['end']-n['onset'];t=np.arange(int(np.ceil(duration*RATE)))/RATE;ratio=2**((n['pitches'][0]-69)/12);at=sr*(3+t*ratio);left=np.floor(at).astype(int);fraction=at-left
  signal=(mono[left]*(1-fraction)+mono[left+1]*fraction)*np.minimum(1,np.minimum(t/.012,(duration-t)/.018));start=round(n['onset']*RATE);pcm[start:start+len(signal)]=signal
 dry=pcm.copy();pcm[4320:]+=.12*dry[2400:-1920]+.06*dry[:-4320]
 save('synthetic-'+variant,pcm,{'kind':'rendered_known_score','variant':variant,'notes':notes,'bpm':120,'bars':16,'performanceSeconds':end,'truth':'authored exact pitch/onsets, resampled A4 bow envelope and fixed room taps; NOT natural performance'})
for movement,seconds in [(2,60),(6,20)]:
 path=ROOT/f'experiments/matchmaker-20261023/artifacts/mov{movement}-48k.f32';pcm=np.fromfile(path,dtype='<f4')[:seconds*RATE]
 if movement==2:
  data=json.loads((ROOT/'experiments/accompaniment-shadow-20261023/artifacts/validation-v2/bach-mov2-fast/compiled.json').read_text());rat=lambda x:float(x['numerator'])/float(x['denominator'])
  notes=[{'id':n['event_id'],'sourceId':'|'.join(n['source_note_ids']),'occurrence':i,'measure':n['measure_label'],'quarter':rat(n['traversal_quarter']),'duration':rat(n['duration_quarter']),'pitches':n['pitches'],'velocity':80} for i,n in enumerate(data['violin_events']) if rat(n['duration_quarter'])>0]
 else:
  data=json.loads((ROOT/'experiments/matchmaker-20261023/artifacts/score-mov6.json').read_text());notes=[{'id':n['id'],'sourceId':n['id'],'occurrence':0,'measure':str(n['measure']),'quarter':n['quarter'],'duration':n['duration_quarter'],'pitches':[] if n['midi'] is None else [n['midi']],'velocity':80} for n in data['events'] if n['measure_ordinal']<7]
 save(f'bach-mov{movement}',pcm,{'kind':'natural_performance','movement':movement,'notes':notes,'bpm':data['quarter_bpm'],'holdout':movement==6,'truth':'estimated alignment evaluation only; NOT reviewed truth','estimatedLabels':f'test-data/real-classical-20261023/follow-mov{movement}.json','sourceSha256':hashlib.sha256(path.read_bytes()).hexdigest()})
for name,x in [('silence',np.zeros(RATE*2)),('noise',np.random.default_rng(20261025).normal(0,.03,RATE*2))]:save(name,x,{'kind':'negative','truth':'synthetic unpitched'})
(OUT/'manifest.json').write_text(json.dumps(items,indent=2));print(json.dumps({'items':len(items),'seconds':sum(x['seconds'] for x in items),'bytes':sum((ROOT/x['file']).stat().st_size for x in items)},indent=2))
