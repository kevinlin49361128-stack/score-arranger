import {expect,it} from 'vitest';
import {SequenceShadowFollower} from './sequenceShadow';
function replay(kind:'intrusion'|'held'|'repeated'){
 const pitches=kind==='intrusion'?[48,49,50,50,55,57,58,59]:[48,48,48,48];
 const notes=pitches.map((pitch,index)=>({id:String(index),sourceId:String(index),occurrence:0,measure:'1',quarter:index,duration:1,pitches:[pitch],velocity:80}));
 const pcm=new Float32Array(pitches.length*.5*48000);let phase=0;
 for(let i=0;i<pcm.length;i++){const t=i/48000,index=Math.floor(t/.5),dt=t-index*.5,remaining=.5-dt;let pitch=pitches[index];if(kind==='intrusion'&&t>=.27&&t<.45)pitch=49;
  phase+=2*Math.PI*440*2**((pitch-69)/12+12*Math.sin(2*Math.PI*5.7*t)/1200)/48000;
  const gain=kind==='held'?Math.min(1,t/.008):remaining<.028?0:Math.max(0,Math.min(1,dt/.008,(remaining-.028)/.008));
  pcm[i]=.08*gain*(Math.sin(phase)+.35*Math.sin(2*phase));
 }
 const f=new SequenceShadowFollower(notes,120,0,0,440);
 for(let first=0,sequence=0;first+4096<=pcm.length;first+=960,sequence++){
  f.update({samples:pcm.slice(first,first+4096),sampleRate:48000,sequence,firstSample:first,availableTime:(first+4096)/48000,centerTime:(first+2048)/48000,rms:0,onset:false});f.tick((first+4096)/48000);
 }
 return f.events;
}
it('a transient does not make a later equal-pitch alternative suppress the first repeated note',()=>{
 const events=replay('intrusion');expect(events.map(e=>e.index)).toEqual([0,1,2,3,4,5,6,7]);
 for(const event of events)expect(event.confirmedAt).toBeGreaterThanOrEqual(event.index*.5);
});
it('continuous vibrato does not consume new same-pitch score occurrences',()=>{expect(replay('held').map(e=>e.index)).toEqual([0]);});
it('separate same-pitch attacks still advance exactly once each',()=>{expect(replay('repeated').map(e=>e.index)).toEqual([0,1,2,3]);});
