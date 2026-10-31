import {it,expect} from 'vitest';
import {writeFileSync} from 'node:fs';
import {PitchDetector} from 'pitchy';
import {SequenceShadowFollower,sequenceEvidence} from '../../src/renderer/accompaniment/sequenceShadow';
import {frequencyMidi} from '../../src/renderer/utils/tuning';
import {tuning} from '../../src/renderer/timbre/tuner';
import type {TimbreLiveSample} from '../../src/renderer/timbre/liveMicrophone';
// Independent authored frequencies; no pitch helper used to generate the oracle.
it('concert-pitch register/timbre matrix through PCM, tuner and causal sequence',()=>{
 const rows=[];
 for(const a4 of [415,440,442])for(const midi of [48,55,62,69,76,81])for(const variant of ['plain','harmonics','vibrato']){
  const hz=a4*Math.pow(2,(midi-69)/12),amp=variant==='plain'?.02:.12;
  const pcm=(first:number,length:number)=>Float32Array.from({length},(_,j)=>{const t=(first+j)/48000;const phase=2*Math.PI*hz*t+(variant==='vibrato'?hz*.01155/5*(1-Math.cos(2*Math.PI*5*t)):0);return amp*(Math.sin(phase)+(variant==='harmonics'?1.4*Math.sin(2*phase)+.5*Math.sin(3*phase):0));});
  const detector=PitchDetector.forFloat32Array(4096),errors=[];let accepted=0;
  for(let first=4800;first<28800;first+=960){const [found,clarity]=detector.findPitch(pcm(first,4096),48000);const cents=100*(frequencyMidi(found,a4)-midi);errors.push(Math.abs(cents));const sample={hz:found,clarity,silent:false,clipped:false,rmsDbfs:-25} as TimbreLiveSample;const target=['C3','G3','D4','A4','E5','A5'][[48,55,62,69,76,81].indexOf(midi)];if(tuning(sample,true,target,a4).cents!==null)accepted++;}
  const notes=[0,1,2].map(i=>({id:String(i),sourceId:String(i),occurrence:0,measure:'1',quarter:i,duration:1,pitches:[midi+i*2],velocity:80}));
  const follower=new SequenceShadowFollower(notes,120,0,0,a4);
  for(let seq=0;seq<68;seq++){const first=seq*960;const samples=Float32Array.from({length:4096},(_,j)=>{const t=(first+j)/48000,n=Math.min(2,Math.floor(t/.5)),f=a4*Math.pow(2,(midi+n*2-69)/12),p=2*Math.PI*f*t+(variant==='vibrato'?f*.01155/5*(1-Math.cos(2*Math.PI*5*t)):0);return amp*(Math.sin(p)+(variant==='harmonics'?1.4*Math.sin(2*p)+.5*Math.sin(3*p):0));});follower.update({samples,sequence:seq,firstSample:first,sampleRate:48000,availableTime:(first+4096)/48000,centerTime:(first+2048)/48000,rms:.1,onset:false});}
  errors.sort((a,b)=>a-b);rows.push({a4,midi,variant,frames:errors.length,p95Cents:errors[Math.floor(errors.length*.95)],accepted,confirmed:follower.events.map(e=>e.index),evidenceAtInitial:sequenceEvidence(pcm(12000,4096),a4).evidence.map((e,i)=>({midi:i+48,e})).sort((a,b)=>b.e-a.e).slice(0,5)});
 }
 if(process.env.SCORE_TUNING_REPORT)writeFileSync(process.env.SCORE_TUNING_REPORT,JSON.stringify(rows,null,2));
 for(const row of rows){expect(row.p95Cents,JSON.stringify(row)).toBeLessThan(row.variant==='vibrato'?25:5);expect(row.accepted).toBe(row.frames);expect(row.confirmed,JSON.stringify(row)).toEqual([0,1,2]);}
});
