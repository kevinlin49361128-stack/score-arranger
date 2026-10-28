"""Trailing-window pYIN probe using existing isolated environment; never future audio.
Only the LAST Viterbi state is emitted; earlier states may change and are discarded.
"""
from __future__ import annotations
import json, os, time, wave
from pathlib import Path
import librosa
import numpy as np
out=Path(os.environ['SCORE_PYIN_OUTPUT']);out.mkdir(parents=True,exist_ok=False)
window=2048;hop=960;history=window+8*hop;rate=48000

def run(pcm:np.ndarray,start:float,end:float)->dict:
    rows=[];cost=[]
    for last in range(max(history,round(start*rate)),min(len(pcm),round(end*rate))+1,hop):
        past=pcm[last-history:last].astype(np.float64)
        begin=time.perf_counter()
        f0,voiced,prob=librosa.pyin(past,sr=rate,fmin=180,fmax=2000,frame_length=window,hop_length=hop,center=False,fill_na=np.nan)
        cost.append((time.perf_counter()-begin)*1000)
        rows.append({'time':last/rate,'center':(last-window/2)/rate,'midi':float(librosa.hz_to_midi(f0[-1])) if np.isfinite(f0[-1]) else None,'voiced':bool(voiced[-1]),'probability':float(prob[-1])})
    return {'rows':rows,'computeMs':{'p50':float(np.median(cost)),'p95':float(np.percentile(cost,95)),'max':max(cost)},'window':window,'pastSamples':history,'hop':hop}
results=[]
for pitch,midi in [('G3',55),('E5',76)]:
    file=Path(f'src/renderer/timbre/reference-audio/LLVln_ArcoVib_{pitch}_p.wav')
    with wave.open(str(file)) as w:
        source_rate=w.getframerate();channels=w.getnchannels();pcm=np.frombuffer(w.readframes(w.getnframes()),dtype='<i2').reshape(-1,channels).astype(np.float64)/32768
    # Native per-channel signal, same fixed left channel as product baseline.
    indices=np.minimum(len(pcm)-1,np.floor(np.arange(round(len(pcm)*rate/source_rate))*source_rate/rate).astype(int))
    mono=pcm[indices,0]  # causal sample-and-hold; no future interpolation/filter taps
    result=run(mono,7,8);valid=[r for r in result['rows'] if r['midi'] is not None]
    result.update(source=str(file),segment=[7,8],nominalMidi=midi,within60Cents=sum(abs(r['midi']-midi)<.6 for r in valid),accepted=len(valid),total=len(result['rows']))
    results.append(result);(out/f'{pitch}.json').write_text(json.dumps(result,indent=2));print(pitch,result['within60Cents'],result['accepted'],result['total'],result['computeMs'],flush=True)
for movement,start,end in [(2,7.8,9.0),(6,4.3,5.5)]:
    pcm=np.fromfile(f'experiments/matchmaker-20261023/artifacts/mov{movement}-48k.f32',dtype='<f4')
    result=run(pcm,start,end);result.update(movement=movement,segment=[start,end],reviewedTruth=False)
    results.append(result);(out/f'mov{movement}.json').write_text(json.dumps(result,indent=2));print(movement,result['computeMs'],flush=True)
(out/'summary.json').write_text(json.dumps({'algorithm':'causal trailing pYIN, final state only; exploratory not product','modelDownload':False,'physicalMicrophone':False,'results':results},indent=2))
