from pathlib import Path
import json, hashlib
import numpy as np
import soundfile as sf
import librosa
ROOT=Path(__file__).resolve().parents[2];A=Path(__file__).parent/'artifacts';D=ROOT/'docs/tempo-stress-20261026'
source=ROOT/'experiments/sequence-shadow-20261025/artifacts/mov6-30s.wav'
y,sr=sf.read(source);y=y[:,0] if y.ndim>1 else y;y=y[round(2.1*sr):];sf.write(A/'natural-control.wav',y,sr,subtype='PCM_16')
rates=[1,.85,1.15,.9,1.1,.85,1.15,1,.9,1.1];parts=[];mapping=[];out=0
for i,start in enumerate(range(0,len(y),3*sr)):
 end=min(len(y),start+3*sr);rate=rates[i];pad=round(.15*sr);a=max(0,start-pad);b=min(len(y),end+pad)
 transformed=librosa.effects.time_stretch(y[a:b],rate=rate);offset=round((start-a)/rate);length=round((end-start)/rate);piece=transformed[offset:offset+length].copy()
 if len(piece)<length:piece=np.pad(piece,(0,length-len(piece)))
 fade=min(round(.005*sr),len(piece)//2);piece[:fade]*=np.linspace(0,1,fade);piece[-fade:]*=np.linspace(1,0,fade)
 mapping.append({'sourceStart':start/sr,'sourceEnd':end/sr,'outputStart':out/sr,'outputEnd':(out+length)/sr,'rate':rate});out+=length;parts.append(piece)
sf.write(A/'natural-variable.wav',np.concatenate(parts),sr,subtype='PCM_16')
# Transformation sanity check, not violin pitch accuracy.
t=np.arange(sr*2)/sr;tone=np.sin(2*np.pi*440*t);pitch=[]
for rate in [.85,1.15]:
 x=librosa.effects.time_stretch(tone,rate=rate);slice=x[sr//4:sr*3//4];freq=np.fft.rfftfreq(len(slice),1/sr)[np.argmax(abs(np.fft.rfft(slice*np.hanning(len(slice)))))];pitch.append({'rate':rate,'peakHz':float(freq)})
(D/'natural-transform.json').write_text(json.dumps({'source':str(source),'sha256':hashlib.sha256(source.read_bytes()).hexdigest(),'cropSeconds':2.1,'sampleRate':sr,'method':'librosa0.11 phase vocoder;3s pieces with150ms context,5ms boundary fade; original unchanged','boundaryWarning':'transformed boundaries and phase-vocoder smearing may cause onset artifacts; not original natural performance or exact alignment truth','mapping':mapping,'toneSanity':pitch},indent=2))
