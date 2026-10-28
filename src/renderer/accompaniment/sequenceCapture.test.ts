import {describe,it,expect} from 'vitest';
import {SequenceCaptureAdapter} from './sequenceCapture';
import type {AudioFrame} from './audio';
const frame=(sequence:number,firstSample=48000+sequence*960):AudioFrame=>({samples:Float32Array.from({length:2048},(_,i)=>(firstSample+i)%7919/7919),sampleRate:48000,sequence,firstSample,availableTime:(firstSample+2048)/48000,centerTime:(firstSample+1024)/48000,rms:.1,onset:false});
describe('實驗收音因果adapter',()=>{
 it('reassembles overlapping native frames once, crops countin and preserves audio timestamps',()=>{
  const a=new SequenceCaptureAdapter(1.025);const out:AudioFrame[]=[];
  for(let k=0;k<12;k++){const input=frame(k);const produced=a.push(input);expect(produced.every(x=>x.availableTime<=input.availableTime+1e-10)).toBe(true);out.push(...produced);}
  expect(out.length).toBeGreaterThan(3);
  out.forEach((x,i)=>{expect(x.firstSample).toBe(i*960);expect(x.sequence).toBe(i);expect(x.availableTime).toBeCloseTo(a.startTime+(i*960+4096)/48000,10);expect(Array.from(x.samples)).toEqual(Array.from(Float32Array.from({length:4096},(_,j)=>(49200+i*960+j)%7919/7919)));});
 });
 it('rejects gaps, rate changes, duplicates and corrupted clock rather than filling silence',()=>{
  for(const mutate of [(x:AudioFrame)=>({...x,sequence:3}),(x:AudioFrame)=>({...x,sampleRate:44100}),(x:AudioFrame)=>({...x,discontinuity:true}),(x:AudioFrame)=>({...x,availableTime:x.availableTime+.01})]){
   const a=new SequenceCaptureAdapter(1);a.push(frame(0));expect(()=>a.push(mutate(frame(1)))).toThrow();
  }
 });
 it('starts a clean epoch on retry and does not retain pre-countin PCM',()=>{
  const a=new SequenceCaptureAdapter(2);expect(a.push(frame(0))).toEqual([]);
  const b=new SequenceCaptureAdapter(1);for(let k=0;k<4;k++)b.push(frame(k));
  expect(()=>a.push(frame(0))).toThrow();expect(()=>new SequenceCaptureAdapter(NaN)).toThrow();
 });
});
