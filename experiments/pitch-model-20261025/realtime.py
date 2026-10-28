"""Wall-clock paced causal file inference, no device input or output."""
from __future__ import annotations
import json,time
from pathlib import Path
import numpy as np
from scipy.signal import firwin,lfilter
import torch,torchcrepe
ROOT=Path(__file__).resolve().parents[2];BASE=Path(__file__).parent
np.random.seed(20261025);torch.manual_seed(20261025);torch.set_num_threads(4);torch.set_num_interop_threads(1)
pcm=np.fromfile(BASE/'artifacts/fixtures/synthetic-faster.f32',dtype='<f4')[:48000*5]
down=lfilter(firwin(63,7000,fs=48000),[1.],pcm)[::3].astype(np.float32)
results=[]
def decode(frame:np.ndarray,model:str,device:str):
 x=torch.from_numpy(frame[None].copy()).to(device);x=(x-x.mean(dim=1,keepdim=True))/x.std(dim=1,keepdim=True).clamp_min(1e-10)
 output=torchcrepe.infer(x,model,device);pitch,p=torchcrepe.postprocess(output.T[None].clone(),50,2006,torchcrepe.decode.weighted_argmax,return_periodicity=True)
 return float(pitch[0,0].cpu()),float(p[0,0].cpu())
with torch.inference_mode():
 for device in ['cpu']+(['mps'] if torch.backends.mps.is_available() else []):
  for model in ['tiny','full']:
   load_start=time.perf_counter();torchcrepe.load.model(device,model);decode(down[:1024],model,device);warmup_ms=(time.perf_counter()-load_start)*1000
   rows=[];clock=time.perf_counter()
   for end in range(1024,len(down)+1,320):
    due=clock+end/16000;now=time.perf_counter()
    if now<due:time.sleep(due-now)
    begin=time.perf_counter();hz,periodicity=decode(down[end-1024:end],model,device);finished=time.perf_counter()
    rows.append({'availableSeconds':end/16000,'dispatchLagMs':(begin-due)*1000,'completeLagMs':(finished-due)*1000,'computeMs':(finished-begin)*1000,'hz':hz,'periodicity':periodicity})
   summary={'device':device,'model':model,'warmupMs':warmup_ms,'frames':len(rows),'cpuThreads':4,'wallSeconds':time.perf_counter()-clock,'physicalMicrophone':False,'queuedFileInferenceOnly':True}
   for key in ['dispatchLagMs','completeLagMs','computeMs']:
    v=[r[key] for r in rows];summary[key]={'p50':float(np.median(v)),'p95':float(np.percentile(v,95)),'max':max(v)}
   results.append({'summary':summary,'rows':rows});print(json.dumps(summary),flush=True)
   (ROOT/'docs/crepe-comparison-20261025/realtime.json').write_text(json.dumps(results,indent=2))
(ROOT/'docs/crepe-comparison-20261025/realtime.json').write_text(json.dumps(results,indent=2))
