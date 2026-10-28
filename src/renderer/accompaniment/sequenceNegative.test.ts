import {it,expect} from 'vitest';
import {SequenceShadowFollower} from './sequenceShadow';
const notes=[{q:0,d:3,p:69},{q:3,d:1,p:71},{q:4,d:2,p:72}].map((x,i)=>({id:String(i),sourceId:String(i),occurrence:0,measure:'1',quarter:x.q,duration:x.d,pitches:[x.p],velocity:80}));
function replay(transient:boolean|number,stop=Infinity){
 const f=new SequenceShadowFollower(notes,120,0,0);
 for(let first=0,k=0;first+4096<48000*3.1;first+=960,k++){
  const samples=Float32Array.from({length:4096},(_,j)=>{const t=(first+j)/48000;if(t>=stop||t>=3)return 0;let p=t<1.5?69:t<2?71:72;if(transient&&t>=.75&&t<.75+(typeof transient==="number"?transient:.06))p=71;const phase=2*Math.PI*440*2**((p-69)/12)*t;return Math.round(.1*Math.min(1,t/.01)*(Math.sin(phase)+.25*Math.sin(2*phase))*32767)/32768;});
  f.update({samples,sampleRate:48000,sequence:k,firstSample:first,availableTime:(first+4096)/48000,centerTime:(first+2048)/48000,rms:0,onset:false});
 }
 return f;
}
it('does not confirm a 60ms intervening pitch as the later score event',()=>{
 const f=replay(true);expect(f.events.map(e=>e.index)).toEqual([0,1,2]);expect(f.events[1].confirmedAt).toBeGreaterThanOrEqual(1.5);
});
it('abrupt silence cannot authorize the unplayed next score note',()=>{
 const f=replay(false,1.75);expect(f.events.map(e=>e.index)).toEqual([0,1]);expect(f.confirmedWindow()).toBeNull();
});

it.each([.08,.10,.16])('an early %ss next-note proposal must not authorize or consume its later real event',duration=>{
 const f=replay(duration);expect(f.events.map(e=>e.index)).toEqual([0,1,2]);
 expect(f.events[1].confirmedAt).toBeGreaterThanOrEqual(1.5);
 expect(f.proposals.some(p=>p.index===1&&p.decision==='defer')).toBe(true);
 expect(f.proposals.some(p=>p.index===1&&p.decision==='rollback')).toBe(true);
});
