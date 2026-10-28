from __future__ import annotations
import json,time
from pathlib import Path
import torch,torchcrepe
import numpy as np
ROOT=Path(__file__).resolve().parents[2]
np.random.seed(20261025);torch.set_num_threads(1);torch.set_num_interop_threads(1);torch.manual_seed(20261025)
results=[]
with torch.inference_mode():
 for model in ['tiny','full']:
  start=time.perf_counter();torchcrepe.load.model('cpu',model);cold=(time.perf_counter()-start)*1000
  x=torch.randn(1,1024);a=torchcrepe.infer(x,model,'cpu')
  # Alter all OTHER rows in a batch; prediction for the current row must not change.
  b=torchcrepe.infer(torch.cat([x,torch.randn(3,1024)*10]),model,'cpu')[0:1]
  error=float((a-b).abs().max());assert a.shape==(1,360) and torch.isfinite(a).all() and error<1e-5
  costs=[]
  for _ in range(30):
   begin=time.perf_counter();torchcrepe.infer(x,model,'cpu');costs.append((time.perf_counter()-begin)*1000)
  t=torch.arange(1024)/16000; sine=torch.sin(2*torch.pi*440*t)[None]; normalized=(sine-sine.mean(dim=1,keepdim=True))/sine.std(dim=1,keepdim=True);
  expected=torchcrepe.postprocess(torchcrepe.infer(normalized,model,'cpu').T[None].clone(),50,2006,torchcrepe.decode.weighted_argmax,return_periodicity=True);
  actual=torchcrepe.predict(sine,16000,hop_length=320,model=model,decoder=torchcrepe.decode.weighted_argmax,return_periodicity=True,pad=False);
  api_difference=float((expected[0]-actual[0]).abs().max());assert api_difference<1e-4
  results.append({'officialApiFrequencyDifferenceHz':api_difference,'knownA4Hz':float(actual[0][0,0]),'model':model,'shape':list(a.shape),'finite':True,'futureBatchMutationMaxDifference':error,'modelLoadMs':cold,'singleFrameInferMs':costs})
(ROOT/'docs/crepe-comparison-20261025/smoke.json').write_text(json.dumps(results,indent=2))
