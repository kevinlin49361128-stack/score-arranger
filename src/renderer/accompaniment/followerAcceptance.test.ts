import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
function report(name:string, data:unknown) {
  const directory=process.env.SCORE_ACCEPTANCE_OUTPUT;
  if(directory){mkdirSync(directory,{recursive:true});writeFileSync(join(directory,`${name}.json`),JSON.stringify(data,null,2),{flag:"wx"});}
}
import { describe, expect, it } from "vitest";
import { AdaptiveFollower } from "./follower";
import type { AccompanimentNote } from "./score";
const notes:AccompanimentNote[]=Array.from({length:64},(_,q)=>({id:`n${q}`,sourceId:`n${q}`,occurrence:0,measure:String(Math.floor(q/4)+1),quarter:q,duration:1,pitches:[[69,71,74,72,76,74,79][q%7]],velocity:80}));
describe('16-bar causal known-pitch acceptance (not microphone or PCM)',()=>{
  for(const direction of [0,-1,1]) it(`tracks gradual tempo direction ${direction} with measured position error`,()=>{
    const f=new AdaptiveFollower(notes,120,0,0),errors:number[]=[];
    let onset=0;
    for(let q=0;q<64;q++){
      const bpm=120+direction*q*.5,duration=60/bpm;
      for(let dt=0;dt<duration-.001;dt+=.02){
        const state=f.observePitch(notes[q].pitches[0],.99,onset+dt,dt===0,.1);
        expect(state.status).not.toBe('hold');
        errors.push(Math.abs(state.quarter-(q+dt/duration)));
      }
      onset+=duration;
    }
    errors.sort((a,b)=>a-b);
    expect(errors[Math.floor(errors.length*.95)]).toBeLessThan(.15);
    report(`pitch-${direction}`,{case:`tempo-${direction}`,bars:16,observations:errors.length,p95QuarterError:errors[Math.floor(errors.length*.95)],maxQuarterError:errors.at(-1),reference:'authored synthetic pitch observations, exact onset, no PCM/mic'});
  });
  it('long silence fails closed and explicit known-start restart reacquires',()=>{
    const f=new AdaptiveFollower(notes,120,0,0);
    for(let t=0;t<.4;t+=.02)f.observePitch(69,.99,t,false,.1);
    let holdAt=0;
    for(let t=.4;t<2;t+=.02){if(f.observePitch(null,0,t,false,0).status==='hold'){holdAt=t;break;}}
    expect(holdAt).toBeLessThan(.86);
    const resumed=new AdaptiveFollower(notes,120,8,2);
    resumed.observePitch(notes[8].pitches[0],.99,2,true,.1);
    expect(resumed.observePitch(notes[8].pitches[0],.99,2.02,false,.1).status).toBe('tracking');
  });
});

describe('16-bar synthetic PCM causal replay',()=>{
  for(const direction of [0,-1,1]) it(`tracks PCM gradual tempo ${direction}`,()=>{
    const rate=48000,window=2048,hop=960;
    const onsets=[0];
    for(let q=0;q<64;q++)onsets.push(onsets[q]+60/(120+direction*q*.5));
    const f=new AdaptiveFollower(notes,120,0,0),errors:number[]=[];
    let sequence=0; const attacks=new Map<number,number>();
    for(let first=0;(first+window)/rate<onsets[64];first+=hop){
      const samples=new Float32Array(window);
      for(let i=0;i<window;i++){
        const t=(first+i)/rate,q=onsets.findIndex((on,j)=>j<64&&on<=t&&onsets[j+1]>t);
        if(q<0)continue;
        const dt=t-onsets[q],left=onsets[q+1]-t,hz=440*2**((notes[q].pitches[0]-69)/12);
        samples[i]=.15*Math.min(1,dt/.006,left/.01)*Math.sin(2*Math.PI*hz*dt);
      }
      const availableTime=(first+window)/rate;
      const state=f.update({samples,sampleRate:rate,sequence:sequence++,firstSample:first,centerTime:(first+window/2)/rate,availableTime,rms:.1,onset:false});
      expect(state.status,`q=${state.quarter} reason=${state.reason}`).not.toBe('hold');
      if(state.status==='tracking')attacks.set(state.anchorQuarter,state.anchorTime-onsets[state.anchorQuarter]);
      const q=onsets.findIndex((on,j)=>j<64&&on<=availableTime&&onsets[j+1]>availableTime);
      errors.push(Math.abs(state.quarter-(q+(availableTime-onsets[q])/(onsets[q+1]-onsets[q]))));
    }
    errors.sort((a,b)=>a-b);
    expect(errors[Math.floor(errors.length*.95)]).toBeLessThan(.25);
    report(`pcm-${direction}`,{bars:16,frames:sequence,seconds:onsets[64],p95QuarterError:errors[Math.floor(errors.length*.95)],maxQuarterError:errors.at(-1),confirmedAttacks:attacks.size,meanAbsoluteOnsetSeconds:[...attacks.values()].reduce((sum,e)=>sum+Math.abs(e),0)/attacks.size,maxAbsoluteOnsetSeconds:Math.max(...[...attacks.values()].map(Math.abs)),physicalMicrophone:false,reference:'authored synthetic PCM exact onset; causal 2048 sample windows, 960 sample hop, 48000 Hz'});
  });
});

describe('16-bar known-score dropout and reentry variants',()=>{
 for(const variant of ['dropout','octave-ambiguous','wrong-sequence'] as const)it(variant,()=>{
  const melody:AccompanimentNote[]=Array.from({length:256},(_,i)=>({id:`s${i}`,sourceId:`s${i}`,occurrence:0,measure:String(Math.floor(i/16)+1),quarter:i*.25,duration:.25,pitches:[[69,71,73,74,76,78,79][i%7]],velocity:80}));
  const follower=new AdaptiveFollower(melody,60,0,0,{silentRecovery:true});let recovered=false,muted=false;
  for(let i=0;i<256;i++){
   for(let dt=0;dt<.249;dt+=.02){
    let midi:number|null=melody[i].pitches[0];
    if(i===31)midi=null;
    if(variant==='octave-ambiguous'&&i===32&&dt>.08&&midi!==null)midi-=12;
    if(variant==='wrong-sequence'&&i>=32&&i<35)midi=50;
    const result=follower.observePitch(midi,.99,i*.25+dt,dt===0,midi===null?0:.1);
    if(result.status==='recovering')muted=true;
    if(result.reason==='confirmed_single_note_recovery')recovered=true;
   }
  }
  if(variant==='wrong-sequence'){expect(recovered).toBe(false);expect(follower.tick(64).status).toBe('hold');}
  else {expect(muted).toBe(true);expect(recovered).toBe(true);expect(follower.tick(64).status).toBe('ended');}
 });
});

it('16-bar synthetic PCM missing note is reacquired through a silent interval',()=>{
 const melody:AccompanimentNote[]=Array.from({length:256},(_,i)=>({id:`pcm${i}`,sourceId:`pcm${i}`,occurrence:0,measure:String(Math.floor(i/16)+1),quarter:i*.25,duration:.25,pitches:[[69,71,73,74,76,78,79][i%7]],velocity:80}));
 const follower=new AdaptiveFollower(melody,60,0,0,{silentRecovery:true}),rate=48000,size=2048,hop=960;
 let frames=0,silentFrames=0,recoveries=0;
 for(let first=0;(first+size)/rate<64;first+=hop){
  const samples=new Float32Array(size);
  for(let i=0;i<size;i++){
   const t=(first+i)/rate,index=Math.floor(t/.25);if(index===31)continue;
   const elapsed=t-index*.25,hz=440*2**((melody[index].pitches[0]-69)/12);
   samples[i]=.15*Math.min(1,elapsed/.006,(.25-elapsed)/.01)*Math.sin(2*Math.PI*hz*elapsed);
  }
  const state=follower.update({samples,sampleRate:rate,sequence:frames++,firstSample:first,centerTime:(first+size/2)/rate,availableTime:(first+size)/rate,rms:.1,onset:false});
  expect(state.status,`${first/rate}: ${state.reason}`).not.toBe('hold');
  if(state.status==='recovering')silentFrames++;
  if(state.reason==='confirmed_single_note_recovery')recoveries++;
 }
 expect(recoveries).toBe(1);expect(silentFrames).toBeGreaterThan(0);
 // PCM attack estimates arrive after the physical onset. Permit the existing
 // 42.7ms frame + 20ms hop latency, bounded to 80ms, rather than require zero latency.
 const quarterAtFileEnd=follower.tick(64).quarter;expect(follower.tick(64.08).status).toBe('ended');
 report('pcm-dropout',{bars:16,notes:256,droppedNoteIndex:31,seconds:64,frames,silentFrames,recoveries,quarterAtFileEnd,endConfirmationUpperBoundSeconds:.08,physicalMicrophone:false});
});
