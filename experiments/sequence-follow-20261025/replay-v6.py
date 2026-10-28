"""Replay frozen v6 using preserved PCM into a new, explicitly named directory."""
from __future__ import annotations
import json,sys
from pathlib import Path
import numpy as np
BASE=Path(__file__).resolve().parent;ROOT=BASE.parents[1]
output=Path(sys.argv[1]);output.mkdir(parents=True,exist_ok=False)
source=(BASE/'run-v6.py').read_text().split('manifest=json.loads')[0].replace('OUT.mkdir(exist_ok=False)','None')
ns={'__file__':str(BASE/'run-v6.py')};exec(compile(source,'frozen-sequence-v6','exec'),ns);ns['OUT']=output
manifest=json.loads((ROOT/'experiments/pitch-model-20261025/artifacts/fixtures/manifest.json').read_text())
results=[]
for item in manifest:results.append(ns['evaluate'](item,np.fromfile(ROOT/item['file'],dtype='<f4')))
for folder in ['', 'v2a','v3','v4','v5','v6']:
 p=BASE/'artifacts'/folder;item=json.loads((p/'holdout.json').read_text());item['name']='replay-'+(folder or 'v1')+'-pause-drop';results.append(ns['evaluate'](item,np.fromfile(p/'holdout.f32',dtype='<f4')))
(output/'summary.json').write_text(json.dumps(results,indent=2,default=lambda x:x.item()))
