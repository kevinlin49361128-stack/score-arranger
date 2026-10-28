from __future__ import annotations
import numpy as np,zlib,struct,base64
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];OUT=Path(__file__).parent/'artifacts'
x=np.fromfile(ROOT/'experiments/matchmaker-20261023/artifacts/mov6-48k.f32',dtype='<f4');rate=48000;n=2048;times=np.arange(2.,3.91,.005);freq=np.fft.rfftfreq(n,1/rate);selected=(freq>=350)&(freq<=2500)
mag=np.array([abs(np.fft.rfft(x[round(t*rate)-n//2:round(t*rate)+n//2]*np.hanning(n)))[selected] for t in times]).T
v=np.clip((20*np.log10(mag+1e-8)-20*np.log10(mag.max())+55)/55,0,1)[::-1];rgb=np.stack([255*v,255*np.maximum(0,(v-.25)/.75),255*np.maximum(0,(v-.65)/.35)],axis=2).astype('uint8')
h,w,_=rgb.shape
chunk=lambda tag,data:struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data)&0xffffffff)
png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(b''.join(b'\0'+row.tobytes() for row in rgb)))+chunk(b'IEND',b'')
svg=['<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="680"><rect width="100%" height="100%" fill="white"/><text x="80" y="25">Bach BWV1002 Double — original PCM time; 2048 sample centered diagnostic STFT, hop 5ms</text>',f'<image x="80" y="50" width="1240" height="530" preserveAspectRatio="none" href="data:image/png;base64,{base64.b64encode(png).decode()}"/>']
for t in np.arange(2,4,.1):
 xp=80+(t-2)/1.9*1240;svg.append(f'<path d="M{xp} 50V580" stroke="#888" opacity=".4"/><text x="{xp-10}" y="610">{t:.1f}</text>')
for hz in [400,500,600,750,880,1000,1500,2000,2400]:
 yp=50+(2500-hz)/2150*530;svg.append(f'<path d="M80 {yp}H1320" stroke="#888" opacity=".4"/><text x="15" y="{yp}">{hz}</text>')
svg.append('<text x="80" y="650">Offline annotation aid only. Centered analysis is NEVER fed into the causal follower.</text></svg>')
(OUT/'spectrogram.html').write_text(''.join(svg))
