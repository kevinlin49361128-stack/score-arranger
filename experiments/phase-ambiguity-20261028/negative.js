import {SequenceShadowFollower} from '/src/renderer/accompaniment/sequenceShadow';

import {AccompanimentSession} from '/src/renderer/accompaniment/session';
import {ShadowOutput,shadowWav} from '/src/renderer/accompaniment/shadowOutput';
const sr=48000;
const note=(i,q,d,p)=>({id:String(i),sourceId:String(i),occurrence:0,measure:'1',quarter:q,duration:d,pitches:[p],velocity:80});
export const cases=[{id:'clean'},...[20,40,60,80,100,160].map(ms=>({id:'transient'+ms,transient:ms/1000})),...[40,80,120].map(ms=>({id:'weak'+ms,ramp:ms/1000})),{id:'abruptStop',stop:1.75},{id:'midnoteSubdivisionStop',subdivision:true,stop:.49}];
export async function check(spec,Driver=SequenceShadowFollower){
 const solo=spec.subdivision?[note(0,0,4,69),note(1,4,2,71)]:[note(0,0,3,69),note(1,3,1,71),note(2,4,2,72)];
 const accompaniment=spec.subdivision?Array.from({length:6},(_,i)=>note(i,i,1,57)):solo;
 const source=new AudioBuffer({sampleRate:sr,numberOfChannels:1,length:sr*3.25}),x=source.getChannelData(0),tone=(p,t)=>Math.sin(2*Math.PI*440*2**((p-69)/12)*t)+.25*Math.sin(4*Math.PI*440*2**((p-69)/12)*t);
 for(let i=0;i<x.length;i++){const t=i/sr;if(t>=(spec.legit?spec.early+3*spec.step:3)||t>=(spec.stop??Infinity))continue;let p=spec.legit?(t<spec.early?69:t<spec.early+spec.step?71:72):(t<1.5?69:t<2?71:72);
  if(spec.transient&&t>=(spec.at??.75)&&t<(spec.at??.75)+spec.transient)p=71;
  let v=tone(p,t);
  if(spec.ramp&&t>=1.5&&t<1.5+spec.ramp){const mix=(t-1.5)/spec.ramp;v=(1-mix)*tone(69,t)+mix*tone(71,t);}
  if(spec.subdivision)v=tone(t<2?69:71,t);
  x[i]=.1*Math.min(1,t/.01)*v;
 }
 const bytes=await shadowWav(source).arrayBuffer(),pcm=(await new OfflineAudioContext(1,1,sr).decodeAudioData(bytes)).getChannelData(0);
 const follower=new Driver(solo,120,0,.3);let now=0,next=0,sequence=0;const ledger=new ShadowOutput(()=>now);const score={title:spec.id,bpm:120,duration:6,solo,accompaniment,parts:[],warnings:[]};const run=new AccompanimentSession({get now(){return now;},schedule:(...a)=>ledger.schedule(...a),cancel:id=>ledger.cancel(id),cancelAll:()=>ledger.cancelAll()},{score,bpm:120,startQuarter:0,startTime:.3,adaptive:true,evidenceGatedStarts:true,reattackOnRecovery:true,shadowFollowerFactory:()=>follower});
 const compute=[];for(now=0;now<3.55;now+=.01){while(next+4096<=pcm.length&&.3+(next+4096)/sr<=now){const t=performance.now();run.feed({samples:pcm.slice(next,next+4096),sampleRate:sr,firstSample:next,sequence:sequence++,availableTime:.3+(next+4096)/sr,centerTime:.3+(next+2048)/sr,rms:0,onset:false});compute.push(performance.now()-t);next+=960;}run.tick();}run.stop();
 const voices=ledger.voices.filter(v=>Math.min(v.off,v.cancelledAt??Infinity)>v.on),onsets=voices.map(v=>({id:v.id,quarter:accompaniment[Number(v.id.split(':')[1])].quarter,sourceOn:v.on-.3,sourceOff:Math.min(v.off,v.cancelledAt??Infinity)-.3}));
 let prefixHash=2166136261;const prefixLength=Math.round((spec.prefixEnd??0)*sr);for(let i=0;i<prefixLength;i++){prefixHash=Math.imul(prefixHash^Math.round(pcm[i]*32768),16777619)>>>0;}
 const falseFuture=onsets.filter(v=>spec.stop?v.sourceOn>=spec.stop:v.quarter===3&&v.sourceOn<1.5);
 return {case:spec.id,candidate:'comparison',onsets,falseFutureAttacks:falseFuture,events:follower.events.map(e=>({index:e.index,entry:e.hypothesisEnteredAt-.3,confirmed:e.confirmedAt-.3})),feedP95Ms:compute.sort((a,b)=>a-b)[Math.floor(compute.length*.95)],physicalInput:false,prefixHash,prefixLength};
}
