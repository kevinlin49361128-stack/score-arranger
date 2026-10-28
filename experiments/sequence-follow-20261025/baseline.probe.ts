/** Experiment only. Product source/configuration is never changed by this runner. */
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {it,expect} from 'vitest';
import {PitchDetector} from 'pitchy';
import {AdaptiveFollower} from '../../src/renderer/accompaniment/follower';
import type {AccompanimentNote} from '../../src/renderer/accompaniment/score';
const base='experiments/sequence-follow-20261025/artifacts/baseline';
const predictionDir=process.env.SCORE_CREPE_PREDICTIONS??'predictions';
const fixtures=JSON.parse(readFileSync(`${base}/fixtures/manifest.json`,'utf8'));
const output=process.env.SCORE_CREPE_REPLAY_OUTPUT;
if(!output||existsSync(output))throw Error('Set SCORE_CREPE_REPLAY_OUTPUT to an absent directory');mkdirSync(output,{recursive:true});
const summaries:unknown[]=[];
const quantile=(v:number[],p:number)=>{const a=v.slice().sort((a,b)=>a-b);return a.length?a[Math.min(a.length-1,Math.floor(a.length*p))]:null;};
for(const item of fixtures)it(item.name,()=>{
 const bytes=readFileSync(item.file);const pcm=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
 let notes:AccompanimentNote[]=item.notes??[{id:'sustain',sourceId:'sustain',occurrence:0,measure:'1',quarter:0,duration:item.seconds*2,pitches:[item.nominalMidi??69],velocity:80}];
 const duration=notes.at(-1)!.quarter+notes.at(-1)!.duration;
 const reference=item.kind==='natural_performance'?JSON.parse(readFileSync(item.estimatedLabels,'utf8')).notes:[];
 for(const method of (process.env.SCORE_CREPE_METHODS??'pitchy,tiny,full').split(',')){
  const predictions=JSON.parse(readFileSync(`${base}/${predictionDir}/${method==='pitchy'?'tiny':method}-${item.name}.json`,'utf8')).rows;
  const detector=PitchDetector.forFloat32Array(2048);let follower:AdaptiveFollower|null=item.kind==='natural_performance'?null:new AdaptiveFollower(notes,item.bpm??120,0,0,{silentRecovery:true});
  const counts:Record<string,number>={},errors:number[]=[],onsets=new Map<number,number>(),trace:unknown[]=[],costs:number[]=[],pitchErrors:number[]=[];let totalTarget=0,acceptedTarget=0,correct=0,octaveErrors=0,acceptedAll=0,firstHold:unknown=null,sequence=0,startTime:number|null=follower?0:null,reentries=0;
  for(const predicted of predictions){
   const available=predicted.availableTime,first=Math.round(available*48000)-2048,samples=pcm.slice(first,first+2048);let power=0;for(const s of samples)power+=s*s;const rms=Math.sqrt(power/2048);
   let midi:number|null=predicted.midi,accepted=predicted.accepted,center=predicted.centerTime,clarity=predicted.periodicity;
   const begin=performance.now();
   if(method==='pitchy'){const [hz,c]=detector.findPitch(samples,48000);midi=hz>0?69+12*Math.log2(hz/440):null;clarity=c;center=(first+1024)/48000;accepted=midi!==null&&c>=.85&&rms>=.003;}
   if(accepted)acceptedAll++;
   let target:number|null=null;
   if(item.kind==='real_isolated_note')target=item.nominalMidi;
   if(item.kind==='rendered_known_score'){const n=item.notes.find((n:any)=>n.performed&&center>=n.onset+.04&&center<n.end-.04);if(n)target=n.pitches[0];}
   if(target!==null){totalTarget++;if(accepted&&midi!==null){acceptedTarget++;const error=Math.abs(midi-target);pitchErrors.push(error*100);if(error<.6)correct++;if(Math.abs(error-12)<.6||Math.abs(error-24)<.6)octaveErrors++;}}
   if(!follower&&accepted&&midi!==null&&Math.abs(midi-notes[0].pitches[0])<.6){startTime=center;follower=new AdaptiveFollower(notes,item.bpm,0,center,{silentRecovery:true});}
   if(!follower){costs.push(performance.now()-begin);continue;}
   const state=method==='pitchy'?follower.update({samples,sampleRate:48000,sequence:sequence++,firstSample:first,centerTime:center,availableTime:available,rms,onset:false}):(follower.observePitch(accepted?midi:null,accepted?1:0,center,false,rms),follower.tick(available));
   // Neural periodicity is gated separately; binary clarity is adapter evidence,
   // not a claim that network confidence equals Pitchy clarity/probability.
   costs.push(performance.now()-begin);counts[state.status]=(counts[state.status]??0)+1;
   if(state.status==='hold'&&!firstHold)firstHold={time:available,...state};
   if(state.reason==='confirmed_pause_reentry'||state.reason==='confirmed_single_note_recovery')reentries++;
   if(item.kind==='rendered_known_score'&&state.status==='tracking'){
    let i=0;for(let j=0;j<item.notes.length;j++)if(item.notes[j].onset<=available)i=j;const n=item.notes[i];
    const truth=i+Math.min(1,Math.max(0,(available-n.onset)/(n.end-n.onset)));errors.push(Math.abs(state.quarter-truth));
    if(Number.isInteger(state.anchorQuarter)&&item.notes[state.anchorQuarter]?.performed)onsets.set(state.anchorQuarter,state.anchorTime-item.notes[state.anchorQuarter].onset);
   }
   trace.push({time:available,center,midi,accepted,...state});
  }
  const estimateDiagnostics=[];
  if(item.kind==='natural_performance')for(let t=1;t<item.seconds;t++){
   const pred=(trace as any[]).find(r=>r.time>=t),label=reference.find((r:any)=>r.start<=t&&t<r.end);if(!pred||!label)continue;
   const n=notes.find(n=>pred.quarter>=n.quarter&&pred.quarter<n.quarter+n.duration);if(n)estimateDiagnostics.push({time:t,status:pred.status,measure:Number(n.measure),estimatedMeasure:label.measure,difference:Math.abs(Number(n.measure)-label.measure)});
  }
  const final=follower?.snapshot(item.seconds)?.status??'unarmed';
  const summary={fixture:item.name,kind:item.kind,method,frames:predictions.length,startTime,counts,firstHold,final,reentries,sourceDuration:item.seconds,referenceDurationQuarters:duration,pitch:{totalTargetFrames:totalTarget,acceptedTargetFrames:acceptedTarget,within60Cents:correct,octaveErrors,p95AbsoluteCents:quantile(pitchErrors,.95),acceptedAll},knownTiming:item.kind==='rendered_known_score'?{trackingFrames:errors.length,p95QuarterError:quantile(errors,.95),maxQuarterError:errors.length?Math.max(...errors):null,confirmedPerformedOnsets:onsets.size,performedNotes:item.notes.filter((n:any)=>n.performed).length,meanAbsoluteOnsetSeconds:onsets.size?[...onsets.values()].reduce((s,e)=>s+Math.abs(e),0)/onsets.size:null,maxAbsoluteOnsetSeconds:onsets.size?Math.max(...[...onsets.values()].map(Math.abs)):null}:null,estimatedNaturalDiagnostic:estimateDiagnostics.length?{points:estimateDiagnostics.length,meanAbsoluteMeasureDifference:estimateDiagnostics.reduce((s,e)=>s+e.difference,0)/estimateDiagnostics.length,notReviewedTruth:true,trace:estimateDiagnostics}:null,jsProcessingMs:{p50:quantile(costs,.5),p95:quantile(costs,.95),excludesNeuralInference:method!=='pitchy'}};
  summaries.push(summary);writeFileSync(`${output}/${method}-${item.name}.json`,JSON.stringify({summary,trace},null,2));
  expect(costs.every(Number.isFinite)).toBe(true);
 }
 writeFileSync(`${output}/summary.json`,JSON.stringify(summaries,null,2));
});
