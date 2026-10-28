import {describe,it,expect} from 'vitest';
import {writeFileSync} from 'node:fs';
import {SequenceShadowFollower} from './sequenceShadow';
const pitches=[67,72,69,76,71,74];
const span=.43;
function replay(origin:number,fade:number){
 const notes=pitches.map((p,i)=>({id:`timing-${i}`,sourceId:`timing-${i}`,occurrence:0,measure:'1',quarter:i,duration:1,pitches:[p],velocity:80}));
 const follower=new SequenceShadowFollower(notes,60/span,0,origin);
 const signal=(t:number)=>{let result=0;for(let n=0;n<pitches.length;n++){
  const elapsed=t-n*span;if(elapsed<0||elapsed>=span+fade)continue;
  const gain=fade===0?1:Math.min(1,elapsed/fade)*Math.min(1,(span+fade-elapsed)/fade);
  const hz=440*2**((pitches[n]-69)/12);result+=.1*gain*(Math.sin(2*Math.PI*hz*t)+.3*Math.sin(4*Math.PI*hz*t));
 }return result;};
 for(let k=0;k*960+4096<48000*(pitches.length*span+.1);k++){
  const first=k*960;
  follower.update({samples:Float32Array.from({length:4096},(_,j)=>signal((first+j)/48000)),sequence:k,firstSample:first,sampleRate:48000,availableTime:origin+(first+4096)/48000,centerTime:origin+(first+2048)/48000,rms:.07,onset:false});
 }
 return follower.events;
}
describe('候選時間與聲學起音分開',()=>{
 it('rejects the existing mic frame contract instead of silently misreading it',()=>{
  const notes=[{id:'mic',sourceId:'mic',occurrence:0,measure:'1',quarter:0,duration:1,pitches:[69],velocity:80}];
  for(const sampleRate of [44100,48000]){
   const firstSample=sampleRate*10;
   const f=new SequenceShadowFollower(notes,120,0,10);
   const result=f.update({samples:new Float32Array(2048),sequence:0,firstSample,sampleRate,availableTime:(firstSample+2048)/sampleRate,centerTime:(firstSample+1024)/sampleRate,rms:0,onset:false});
   expect(result.status).toBe('hold');expect(result.reason).toBe('shadow_invalid_frame');expect(f.events).toHaveLength(0);
  }
 });
 it('keeps confirmation causal and never labels beam entry as acoustic truth',()=>{
  const rows=replay(0,0);expect(rows.length).toBeGreaterThanOrEqual(5);
  for(const r of rows){expect(r.acousticOnset).toBeNull();expect(r.confirmedAt).toBe(r.available);expect(r.hypothesisEnteredAt).toBe(r.onset);expect(r.confirmedAt).toBeGreaterThanOrEqual(r.hypothesisEnteredAt);expect(r.referenceQuarter).toBe(r.index);expect(r.hypothesisEnteredAt-r.phaseReferenceAt).toBeCloseTo(r.index===0?0:2048/48000,10);}
 });
 it('preserves timestamps under an independent audio clock origin',()=>{
  const a=replay(0,0),b=replay(17.3,0);expect(b.map(x=>x.index)).toEqual(a.map(x=>x.index));
  a.forEach((x,i)=>{expect(b[i].confirmedAt-17.3).toBeCloseTo(x.confirmedAt,8);expect(b[i].hypothesisEnteredAt-17.3).toBeCloseTo(x.hypothesisEnteredAt,8);});
 });
 it('measures fresh hard/soft attacks without fitting a correction',()=>{
  const result=[0,.08].map(fade=>({fade,events:replay(0,fade).map(e=>({index:e.index,truth:e.index*span,entry:e.hypothesisEnteredAt,confirmation:e.confirmedAt,entryDelayMs:1000*(e.hypothesisEnteredAt-e.index*span)}))}));
  expect(result.every(x=>x.events.length>=5)).toBe(true);
  if(process.env.SCORE_TIMING_REPORT)writeFileSync(process.env.SCORE_TIMING_REPORT,JSON.stringify(result,null,2));
 });
});
