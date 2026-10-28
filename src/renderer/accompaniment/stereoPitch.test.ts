import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { PitchDetector } from 'pitchy';
import { channelPitch, selectStereoPitch } from './stereoPitch';
import { AdaptiveFollower } from './follower';
import type { AccompanimentNote } from './score';
function load(pitch:string){
 const b=readFileSync(new URL(`../timbre/reference-audio/LLVln_ArcoVib_${pitch}_p.wav`,import.meta.url));let rate=0,channels=0;
 for(let o=12;o+8<b.length;){const n=b.readUInt32LE(o+4),tag=b.toString('ascii',o,o+4);if(tag==='fmt '){rate=b.readUInt32LE(o+12);channels=b.readUInt16LE(o+10);if(b.readUInt16LE(o+8)!==1||b.readUInt16LE(o+22)!==16)throw Error('WAV encoding');}
 if(tag==='data'){const a=Array.from({length:channels},()=>new Float32Array(n/2/channels));for(let i=0;i<a[0].length;i++)for(let c=0;c<channels;c++)a[c][i]=b.readInt16LE(o+8+(i*channels+c)*2)/32768;return {a,rate};}o+=8+n+n%2;}throw Error('Missing PCM');
}
function report(name:string,result:unknown){const dir=process.env.SCORE_STEREO_OUTPUT;if(dir){mkdirSync(dir,{recursive:true});writeFileSync(`${dir}/${name}.json`,JSON.stringify(result,null,2),{flag:'wx'});}}
it('disagreement rejects unrelated pitches, equal-confidence octaves and weak evidence',()=>{
 const p=(frequency:number,clarity:number,channel=0)=>({frequency,clarity,channel,rms:.1});
 expect(selectStereoPitch([p(196,.99),p(220,.9,1)])).toBeNull();
 expect(selectStereoPitch([p(196,.99),p(392,.99,1)])).toBeNull();
 expect(selectStereoPitch([p(196,.5),p(392,.6,1)])).toBeNull();
 expect(selectStereoPitch([p(588,.91),p(196,.99,1)])?.channel).toBe(1);
});
describe('unchanged real isolated recordings, development 2–7s vs unseen temporal segment 7–12s',()=>{
 for(const [name,midi] of [['G3',55],['A4',69],['E5',76]] as const)for(const start of [2,7])it(`${name} ${start}s`,()=>{
  const {a,rate}=load(name),detector=PitchDetector.forFloat32Array(2048);const stats={total:0,leftCorrect:0,rightCorrect:0,meanCorrect:0,selectedCorrect:0,selectedMissing:0};
  for(let last=start*rate;last<=(start+5)*rate;last+=Math.round(rate*.02)){
   const channels=a.map(c=>c.slice(last-2048,last));const pitches=channels.map((c,i)=>channelPitch(c,rate,i,detector));const selected=selectStereoPitch(pitches);
   const mean=channels[0].map((v,i)=>(v+channels[1][i])/2);const mixed=channelPitch(mean,rate,2,detector);
   const correct=(p:typeof selected)=>p!==null&&p.clarity>=.85&&p.rms>=.003&&Math.abs(69+12*Math.log2(p.frequency/440)-midi)<.6;
   stats.total++;stats.leftCorrect+=Number(correct(pitches[0]));stats.rightCorrect+=Number(correct(pitches[1]));stats.meanCorrect+=Number(correct(mixed));stats.selectedCorrect+=Number(correct(selected));stats.selectedMissing+=Number(!selected);
  }
  report(`${name}-${start}`,{...stats,rate,window:2048,physicalMicrophone:false,reference:'nominal filename pitch; not reviewed intonation/onset truth',start,seconds:5});
  expect(stats.selectedCorrect/stats.total).toBeGreaterThan(.95);
  expect(stats.selectedCorrect).toBeGreaterThanOrEqual(stats.leftCorrect);
 });
});
it('16 bars with unseen G3 recording segment, independent stereo PCM and exact authored timing',()=>{
 const {a,rate:sourceRate}=load('G3'),rate=48000;
 const notes:AccompanimentNote[]=Array.from({length:64},(_,i)=>({id:String(i),sourceId:String(i),occurrence:0,measure:String(1+Math.floor(i/4)),quarter:i,duration:1,pitches:[[55,57,59,60,62,64,66][i%7]],velocity:80}));
 const onsets:number[]=[];let total=0;for(let i=0;i<64;i++){if(i===20)total+=1;onsets.push(total);total+=60/(120+i*.25);}
 const rendered=a.map(()=>new Float32Array(Math.ceil((total+.15)*rate)));
 for(let i=0;i<64;i++){if(i===40)continue;const duration=60/(120+i*.25),ratio=2**((notes[i].pitches[0]-55)/12),start=Math.round(onsets[i]*rate);
 for(let j=0;j<duration*rate;j++){const t=j/rate,at=(8+t*ratio)*sourceRate,left=Math.floor(at),fraction=at-left,envelope=Math.min(1,t/.012,(duration-t)/.018);
 for(let c=0;c<2;c++)rendered[c][start+j]=(a[c][left]*(1-fraction)+a[c][left+1]*fraction)*envelope;}}
 const results=[];
 for(const enabled of [false,true]){
 const f=new AdaptiveFollower(notes,120,0,0,{silentRecovery:true,stereoEvidence:enabled}),counts:Record<string,number>={},errors:number[]=[],attacks=new Map<number,number>();let firstHold:unknown=null,sequence=0;
 for(let first=0;first+2048<=rendered[0].length;first+=960){const t=(first+2048)/rate,samples=rendered[0].slice(first,first+2048);let energy=0;for(const v of samples)energy+=v*v;
 const state=f.update({samples,secondarySamples:rendered[1].slice(first,first+2048),sampleRate:rate,sequence:sequence++,firstSample:first,availableTime:t,centerTime:(first+1024)/rate,rms:Math.sqrt(energy/2048),onset:false});
 counts[state.status]=(counts[state.status]??0)+1;if(state.status==='hold'&&!firstHold)firstHold={time:t,...state};
 if(state.status==='tracking'){let index=0;for(let i=0;i<64;i++)if(onsets[i]<=t)index=i;errors.push(Math.abs(state.quarter-index-Math.min(1,(t-onsets[index])/(60/(120+index*.25)))));attacks.set(state.anchorQuarter,state.anchorTime-onsets[state.anchorQuarter]);}}
 errors.sort((a,b)=>a-b);results.push({enabled,counts,firstHold,seconds:total,frames:sequence,p95QuarterError:errors[Math.floor(errors.length*.95)],confirmedAttacks:attacks.size,meanAbsoluteOnsetSeconds:[...attacks.values()].reduce((s,x)=>s+Math.abs(x),0)/attacks.size,final:f.tick(total+.15).status});
 }
 report('rendered-holdout',{results,reference:'authored 16-bar 64-note onset truth, rendered stereo G3 segment starting8s, accel + pause + omitted note; not natural passage performance',physicalMicrophone:false});
 expect(results[1].firstHold).toBeNull();expect(results[1].final).toBe('ended');expect(results[1].p95QuarterError).toBeLessThan(.25);
});
