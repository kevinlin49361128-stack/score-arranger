import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe,it,expect } from 'vitest';
import { AdaptiveFollower } from './follower';
import type { AccompanimentNote } from './score';

// CC0 VSCO A4 recording, unchanged on disk. Rendered notes are resampled synthetic
// performances, NOT a real player performing this passage and not hardware input.
function loadSample(){
 const bytes=readFileSync(new URL('../timbre/reference-audio/LLVln_ArcoVib_A4_p.wav',import.meta.url));
 let channels=0,rate=0,bits=0,format=0,data=0,length=0;
 for(let offset=12;offset+8<bytes.length;){const tag=bytes.toString('ascii',offset,offset+4),size=bytes.readUInt32LE(offset+4);if(tag==='fmt '){format=bytes.readUInt16LE(offset+8);channels=bytes.readUInt16LE(offset+10);rate=bytes.readUInt32LE(offset+12);bits=bytes.readUInt16LE(offset+22);}if(tag==='data'){data=offset+8;length=size;break;}offset+=8+size+(size%2);}
 if(format!==1||bits!==16||!data||rate!==44100)throw Error('Unexpected licensed sample encoding');
 const values=new Float32Array(length/(2*channels));
 for(let i=0;i<values.length;i++){for(let c=0;c<channels;c++)values[i]+=bytes.readInt16LE(data+2*(i*channels+c))/32768/channels;}
 let power=0;for(let i=rate*3;i<rate*4;i++)power+=values[i]**2;
 const gain=.1/Math.sqrt(power/rate);for(let i=0;i<values.length;i++)values[i]*=gain;
 return {values,rate};
}
const sample=loadSample();
const score:AccompanimentNote[]=Array.from({length:64},(_,i)=>({id:`sample${i}`,sourceId:`sample${i}`,occurrence:0,measure:String(Math.floor(i/4)+1),quarter:i,duration:1,pitches:[[67,69,71,72,74,76,78][i%7]],velocity:80}));
function render(direction:number,pause:boolean,drop:boolean){
 const rate=48000,onsets:number[]=[];let time=0;
 for(let i=0;i<64;i++){if(pause&&i===16)time+=2;onsets.push(time);time+=60/(120+direction*i*.5);}
 const end=time,pcm=new Float32Array(Math.ceil((end+.12)*rate));
 for(let i=0;i<64;i++){
  if(drop&&i===31)continue;
  const duration=60/(120+direction*i*.5),ratio=2**((score[i].pitches[0]-69)/12),start=Math.round(onsets[i]*rate);
  for(let j=0;j<duration*rate&&start+j<pcm.length;j++){
   const dt=j/rate,source=sample.rate*(3+dt*ratio),index=Math.floor(source),fraction=source-index;
   pcm[start+j]=((1-fraction)*sample.values[index]+fraction*sample.values[index+1])*Math.min(1,dt/.012,(duration-dt)/.018);
  }
 }
 // Fixed mild two-tap room tail. Ground-truth note timing remains the dry onset.
 const dry=pcm.slice();for(let i=4320;i<pcm.length;i++)pcm[i]+=.12*dry[i-1920]+.06*dry[i-4320];
 return {pcm,onsets,end,rate};
}

describe('16-bar known-score rendered violin sample replay',()=>{
 for(const enabled of [false,true])for(const variant of ['steady','slower','faster','pause','drop','pause-drop'] as const)it(`${variant} recovery=${enabled}`,()=>{
  const {pcm,onsets,end,rate}=render(variant==='slower'?-1:variant==='faster'?1:0,variant.includes('pause'),variant.includes('drop'));
  const follower=new AdaptiveFollower(score,120,0,0,{silentRecovery:enabled});
  const counts:Record<string,number>={},recoveries:Array<{time:number;quarter:number;reason:string}>=[],errors:number[]=[];
  let frames=0,firstHold:unknown=null;const attacks=new Map<number,number>();
  for(let first=0;first+2048<=pcm.length;first+=960){
   const availableTime=(first+2048)/rate;
   const samples=pcm.slice(first,first+2048);let energy=0;for(const value of samples)energy+=value*value;
   const state=follower.update({samples,sampleRate:rate,sequence:frames++,firstSample:first,centerTime:(first+1024)/rate,availableTime,rms:Math.sqrt(energy/samples.length),onset:false});
   counts[state.status]=(counts[state.status]??0)+1;
   if(state.status==='hold'&&!firstHold)firstHold={time:availableTime,...state};
   if(state.reason==='confirmed_pause_reentry'||state.reason==='confirmed_single_note_recovery')recoveries.push({time:availableTime,quarter:state.anchorQuarter,reason:state.reason});
   let q=0;for(let i=0;i<64;i++)if(onsets[i]<=availableTime)q=i;
   if(state.status==='tracking')attacks.set(state.anchorQuarter,state.anchorTime-onsets[state.anchorQuarter]);
   if(state.status==='tracking')errors.push(Math.abs(state.quarter-(q+Math.min(1,(availableTime-onsets[q])/(60/(120+(variant==='slower'?-1:variant==='faster'?1:0)*q*.5))))));
  }
  errors.sort((a,b)=>a-b);
  const result={variant,enabled,confirmedAttacks:attacks.size,meanAbsoluteOnsetSeconds:[...attacks.values()].reduce((sum,e)=>sum+Math.abs(e),0)/attacks.size,maxAbsoluteOnsetSeconds:Math.max(...[...attacks.values()].map(Math.abs)),reentryDelays:recoveries.map(r=>({quarter:r.quarter,secondsAfterConfirmedNoteOnset:r.time-onsets[r.quarter]})),bars:16,notes:64,seconds:end,frames,counts,firstHold,recoveries,p95TrackingQuarterError:errors[Math.floor(errors.length*.95)],maxTrackingQuarterError:errors.at(-1),render:'CC0 VSCO A4, resampled exact score onsets, 12/18ms bow envelope, 40/90ms mild room taps',naturalPerformance:false,physicalMicrophone:false};
  const output=process.env.SCORE_SAMPLE_REPLAY_OUTPUT;if(output){mkdirSync(output,{recursive:true});writeFileSync(join(output,`${variant}-${enabled}.json`),JSON.stringify(result,null,2),{flag:'wx'});}
  if(!enabled&&(variant.includes('pause')||variant.includes('drop'))){expect(firstHold).not.toBeNull();return;}
  expect(firstHold,JSON.stringify(firstHold)).toBeNull();
  expect(follower.tick(end+.12).status).toBe('ended');
  expect(result.p95TrackingQuarterError).toBeLessThan(.25);
  if(variant.includes('pause')||variant.includes('drop'))expect(recoveries.length).toBeGreaterThan(0);
 });
});
