"""Causal spectral candidates + bounded online beam; isolated, no audio devices."""
from __future__ import annotations
from dataclasses import dataclass
from pathlib import Path
import hashlib,json,time
import numpy as np
from scipy.ndimage import maximum_filter1d,median_filter
ROOT=Path(__file__).resolve().parents[2]
BASE=Path(__file__).parent
OUT=BASE/'artifacts'/'v6';OUT.mkdir(exist_ok=False)
DOC=ROOT/'docs/sequence-follow-20261025'
RATE=48000;WINDOW=4096;HOP=960
@dataclass
class Hypothesis:
 index:int
 entered:float
 cost:float
 tempo:float

class SequenceFollower:
 def __init__(self,notes:list[dict],bpm:float)->None:
  self.notes=notes;self.beam=[Hypothesis(0,0.,0.,60/bpm)];self.last_index=-1;self.pending=-1;self.pending_count=0;self.events:list[dict]=[];self.silence_start:float|None=None;self.last_time=0.;self.confidence=0.
 def update(self,evidence:np.ndarray,rms:float,t:float,onset:bool=False)->dict:
  dt=t-self.last_time;self.last_time=t
  supported=max((evidence[p-48] for h in self.beam for j in range(h.index,min(len(self.notes),h.index+3)) for p in self.notes[j]['pitches'] if 48<=p<=96),default=0.)
  if rms<.003 or supported<.10:
   for h in self.beam:h.entered+=dt
   self.silence_start=t if self.silence_start is None else self.silence_start
   return {'time':t,'index':max(0,self.last_index),'quarter':float(max(0,self.last_index)),'status':'hold','confidence':0.}
  self.silence_start=None
  options:dict[int,Hypothesis]={}
  for h in self.beam:
   for jump in [0,1,2]:
    j=h.index+jump
    if j>=len(self.notes):continue
    elapsed=t-h.entered
    if jump and elapsed<.10:continue
    pitches=self.notes[j]['pitches'];strength=max((evidence[p-48] for p in pitches if 48<=p<=96),default=.02)
    cost=h.cost-float(np.log(max(.015,strength)))
    tempo=h.tempo;entered=h.entered
    if jump:
     expected=sum(self.notes[k]['duration'] for k in range(h.index,j))*tempo
     cost+=2.0+(1.3 if jump==2 else 0)+min(4.,abs(np.log(max(.08,elapsed)/max(.08,expected))))
     if jump==1 and self.notes[j]['pitches']==self.notes[h.index]['pitches']:
      if not onset:continue
      cost-=4.
     entered=t
     if jump==1:tempo=.8*tempo+.2*min(1.5,max(.20,elapsed/self.notes[h.index]['duration']))
    candidate=Hypothesis(j,entered,cost,tempo)
    if j not in options or cost<options[j].cost:options[j]=candidate
  ranked=sorted(options.values(),key=lambda h:h.cost)[:12]
  floor=ranked[0].cost
  for h in ranked:h.cost-=floor
  self.beam=ranked;best=ranked[0];self.confidence=1-np.exp(-(ranked[1].cost if len(ranked)>1 else 10))
  if best.index==self.pending:self.pending_count+=1
  else:self.pending=best.index;self.pending_count=1
  if self.pending_count>=3 and self.confidence>=.75 and best.index>self.last_index:
   self.events.append({'index':best.index,'estimatedOnset':best.entered,'available':t,'confidence':float(self.confidence)})
   self.last_index=best.index
  q=self.notes[best.index]['quarter']+min(self.notes[best.index]['duration'],max(0,t-best.entered)/best.tempo)
  return {'time':t,'index':best.index,'quarter':q,'status':'tracking' if self.pending_count>=3 else 'uncertain','confidence':float(self.confidence)}

frequencies=np.fft.rfftfreq(WINDOW,1/RATE)
harmonics=np.arange(1,9)
pitches=np.arange(48,97)
bins=np.rint((440*2**((pitches[:,None]-69)/12))*harmonics[None,:]*WINDOW/RATE).astype(int)
bins=np.minimum(len(frequencies)-1,bins)
def features(x:np.ndarray)->tuple[np.ndarray,float]:
 rms=float(np.sqrt(np.mean(x*x)))
 spectrum=np.abs(np.fft.rfft((x-x.mean())*np.hanning(WINDOW)))
 # Local whitening removes broad spectral envelope; keep competing harmonics.
 power=spectrum[4:680]**2+1e-12
 flatness=float(np.exp(np.mean(np.log(power)))/np.mean(power))
 if flatness>.20:return np.zeros(49),0.
 whitened=np.log1p(spectrum/(median_filter(spectrum,size=31)+.02))
 peaks=maximum_filter1d(whitened,size=3)
 score=(peaks[bins]/np.sqrt(harmonics)).sum(axis=1)
 score=np.exp((score-score.max())*.7);score/=max(1e-10,score.max())
 return score,rms

def evaluate(item:dict,pcm:np.ndarray)->dict:
 notes=item.get('notes') or [{'quarter':0,'duration':item['seconds']*2,'pitches':[item.get('nominalMidi',69)]}]
 follower=SequenceFollower(notes,item.get('bpm',120));trace=[];costs=[];errors=[];top=[];envelope=[];last_onset=-1.
 for end in range(WINDOW,len(pcm)+1,HOP):
  begin=time.perf_counter();evidence,rms=features(pcm[end-WINDOW:end]);short_rms=float(np.sqrt(np.mean(pcm[end-480:end]**2))); onset=len(envelope)>=4 and short_rms>max(.005,min(envelope[-4:])*1.8) and end/RATE-last_onset>.12
  if onset:last_onset=end/RATE
  envelope.append(short_rms);state=follower.update(evidence,rms,end/RATE,0<=end/RATE-last_onset<=.10);costs.append((time.perf_counter()-begin)*1000)
  state['topCandidates']=[int(pitches[j]) for j in np.argsort(evidence)[-5:][::-1]];trace.append(state)
  if item['kind']=='rendered_known_score':
   note=next((n for n in notes if n['onset']<=end/RATE<n['end']),None)
   if note:
    truth=note['quarter']+(end/RATE-note['onset'])/(note['end']-note['onset'])*note['duration'];errors.append(abs(state['quarter']-truth))
  elif item['kind']=='real_isolated_note':top.append(item['nominalMidi'] in state['topCandidates'])
 events=follower.events;metrics=None
 if item['kind']=='rendered_known_score':
  actual=[n for n in notes if n['performed']];matched=[];false=[];seen=set()
  for ev in events:
   n=notes[ev['index']]
   # Confirmation must fall within this performed note, permitting 150ms release lag.
   if n['performed'] and n['onset']<=ev['available']<=n['end']+.15 and ev['index'] not in seen:matched.append(ev);seen.add(ev['index'])
   else:false.append(ev)
  onset=[abs(ev['estimatedOnset']-notes[ev['index']]['onset']) for ev in matched]
  resume=notes[16]['onset'] if 'pause' in item['name'] else None
  reentry=next((ev['available']-resume for ev in matched if resume is not None and ev['index']==16),None)
  metrics={'performed':len(actual),'confirmedCorrectIndex':len(matched),'unconfirmed':len(actual)-len(matched),'falseOrRepeatedConfirmations':len(false),'onsetP95Seconds':float(np.percentile(onset,95)) if onset else None,'positionP95QuarterAllFrames':float(np.percentile(errors,95)),'pauseReentrySeconds':reentry,'lastNoteReached':follower.last_index==len(notes)-1}
  metrics['strictPass']=metrics['unconfirmed']==0 and not false and metrics['positionP95QuarterAllFrames']<.25 and metrics['onsetP95Seconds']<.15 and (resume is None or reentry is not None and reentry<.5)
 summary={'fixture':item['name'],'kind':item['kind'],'frames':len(trace),'metrics':metrics,'nominalTop5Coverage':sum(top)/len(top) if top else None,'computeMsP50':float(np.median(costs)),'computeMsP95':float(np.percentile(costs,95)),'windowMs':WINDOW/RATE*1000,'lastIndex':follower.last_index,'scoreNotes':len(notes),'naturalTruthAvailable':False}
 (OUT/f"{item['name']}.json").write_text(json.dumps({'summary':summary,'events':events,'trace':trace},indent=2,default=lambda x:x.item()));print(json.dumps(summary,default=lambda x:x.item()),flush=True);return summary

manifest=json.loads((ROOT/'experiments/pitch-model-20261025/artifacts/fixtures/manifest.json').read_text())
freeze={'algorithmSha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),'protocolSha256':hashlib.sha256((DOC/'protocol.json').read_bytes()).hexdigest(),'holdoutOpened':False}
(DOC/'freeze-v6.json').write_text(json.dumps(freeze,indent=2,default=lambda x:x.item()))
results=[]
for item in manifest:
 if item['kind'] not in ['real_isolated_note','rendered_known_score','natural_performance','negative']:continue
 results.append(evaluate(item,np.fromfile(ROOT/item['file'],dtype='<f4')))
# Regressions are development data, never relabeled holdout.
for folder in ['', 'v2a','v3','v4','v5']:
 previous=BASE/'artifacts'/folder
 if (previous/'holdout.json').exists():
  old=json.loads((previous/'holdout.json').read_text());old['name']='regression-'+(folder or 'v1')+'-pause-drop';results.append(evaluate(old,np.fromfile(previous/'holdout.f32',dtype='<f4')))
# New held-out timbre/sequence disturbance, deterministic, generated after freeze.
rng=np.random.default_rng(251030);notes=[];cursor=0.
melody=rng.choice(np.arange(55,84),size=64,replace=True)
for i,pitch in enumerate(melody):
 if i==16:cursor+=2
 duration=.42+.08*np.sin(i/7)
 notes.append({'quarter':i,'duration':1,'pitches':[int(pitch)],'onset':cursor,'end':cursor+duration,'performed':i!=31});cursor+=duration
pcm=rng.normal(0,.0008,int((cursor+.2)*RATE))
for n in notes:
 if not n['performed']:continue
 start=round(n['onset']*RATE);count=round((n['end']-n['onset'])*RATE);t=np.arange(count)/RATE;hz=440*2**((n['pitches'][0]-69+.12)/12)
 env=np.minimum(1,t/.025)*np.minimum(1,((count-1)/RATE-t)/.04)
 signal=.08*env*(.25*np.sin(2*np.pi*hz*t)+.4*np.sin(4*np.pi*hz*t)+np.sin(6*np.pi*hz*t))
 pcm[start:start+count]+=signal
holdout={'name':'new-holdout-pause-drop','kind':'rendered_known_score','seconds':len(pcm)/RATE,'bpm':60/.42,'notes':notes,'truth':'authored synthetic, not natural performance'}
(OUT/'holdout.json').write_text(json.dumps(holdout,indent=2,default=lambda x:x.item()));pcm.astype('<f4').tofile(OUT/'holdout.f32')
results.append(evaluate(holdout,pcm));(DOC/'summary-v6.json').write_text(json.dumps(results,indent=2,default=lambda x:x.item()))
