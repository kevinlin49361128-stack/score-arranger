from __future__ import annotations
import json,time,hashlib,os,importlib.metadata as metadata
from pathlib import Path
import numpy as np
from scipy.signal import firwin,lfilter
import torch,torchcrepe
ROOT=Path(__file__).resolve().parents[2];BASE=Path(__file__).parent;run=os.environ.get('SCORE_CREPE_RUN','seeded');OUT=BASE/'artifacts'/f'predictions-{run}';OUT.mkdir(parents=True,exist_ok=False)
threads=int(os.environ.get("SCORE_CREPE_THREADS","4"));torch.set_num_threads(threads);torch.set_num_interop_threads(1);np.random.seed(20261025);torch.manual_seed(20261025)
fixtures=json.loads((BASE/'artifacts/fixtures/manifest.json').read_text());kernel=firwin(63,7000,fs=48000);delay=31/48000

def normalize(frames:torch.Tensor)->torch.Tensor:
 frames=frames-frames.mean(dim=1,keepdim=True);return frames/frames.std(dim=1,keepdim=True).clamp_min(1e-10)
def decode(frames:torch.Tensor,model:str):
 probabilities=torchcrepe.infer(frames,model,'cpu')
 return torchcrepe.postprocess(probabilities.T[None].clone(),fmin=50,fmax=2006,decoder=torchcrepe.decode.weighted_argmax,return_periodicity=True)

def stats(values:list[float])->dict:
 return {'n':len(values),'p50':float(np.median(values)),'p95':float(np.percentile(values,95)),'max':max(values)}
summary=[]
with torch.inference_mode():
 for model in ['tiny','full']:
  before=time.perf_counter();torchcrepe.load.model('cpu',model);load_ms=(time.perf_counter()-before)*1000
  decode(normalize(torch.zeros(1,1024)),model)
  for item in fixtures:
   pcm=np.fromfile(ROOT/item['file'],dtype='<f4');assert hashlib.sha256((ROOT/item['file']).read_bytes()).hexdigest()==item['sha256']
   # Strictly causal FIR + decimation. No centered resampling, padding, median,
   # or whole-file Viterbi. Network rows are independent, even in offline batches.
   down=lfilter(kernel,[1.],pcm)[::3].astype(np.float32)
   ends=np.arange(1024,len(down)+1,320);frames=np.stack([down[end-1024:end] for end in ends]);rms=np.sqrt(np.mean(frames**2,axis=1))
   outputs=[];throughput=[];batch=32
   for start in range(0,len(frames),batch):
    before=time.perf_counter();pitch,periodicity=decode(normalize(torch.from_numpy(frames[start:start+batch])),model);throughput.append((time.perf_counter()-before)*1000)
    outputs.extend(zip(pitch[0].tolist(),periodicity[0].tolist()))
   rows=[{'availableTime':float(end/16000),'centerTime':float((end-512)/16000-delay),'midi':float(69+12*np.log2(hz/440)),'periodicity':float(prob),'rms':float(power),'accepted':bool(prob>=.5 and power>=.003)} for end,(hz,prob),power in zip(ends,outputs,rms)]
   result={'model':model,'source':item['name'],'frameSize':1024,'sampleRate':16000,'hop':320,'causalFilterDelaySeconds':delay,'gate':.5,'rmsGate':.003,'decoder':'weighted_argmax, independent frames; NO temporal smoothing','batchSize':batch,'offlineBatchMs':stats(throughput),'rows':rows}
   (OUT/f"{model}-{item['name']}.json").write_text(json.dumps(result,separators=(',',':')))
   brief={'model':model,'fixture':item['name'],'frames':len(rows),'accepted':sum(r['accepted'] for r in rows),'batchMs':stats(throughput)}
   # CPU timing with one frame per call; includes normalization and decoder.
   # These durations must not be replaced by offline batch throughput/32.
   if item['name'] in ['G3-7-left','bach-mov6','synthetic-faster']:
    costs=[]
    for index in np.linspace(0,len(frames)-1,min(100,len(frames)),dtype=int):
     before=time.perf_counter();decode(normalize(torch.from_numpy(frames[index:index+1])),model);costs.append((time.perf_counter()-before)*1000)
    queue=0.;peak=0.
    for cost in costs:queue=max(0,queue+cost-20);peak=max(peak,queue)
    brief['singleFrameMs']=stats(costs);brief['simulated20msHopBacklogMaxMs']=peak
   summary.append(brief);print(json.dumps(brief),flush=True)
  (OUT/f'{model}-load.json').write_text(json.dumps({'model':model,'warmModelLoadMs':load_ms}))
summary_doc={'version':metadata.version('torchcrepe'),'torch':torch.__version__,'cpuThreads':threads,'randomSeed':20261025,'configurationFixedBeforeEvaluation':True,'batchingIsOfflineThroughputNotRealtimeLatency':True,'inputSamplesNeverBeyondAvailableTime':True,'fixtures':summary}
(ROOT/f'docs/crepe-comparison-20261025/inference-summary-{run}.json').write_text(json.dumps(summary_doc,indent=2))
