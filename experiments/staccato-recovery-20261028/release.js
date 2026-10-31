import {AccompanimentSession} from '/src/renderer/accompaniment/session';
import {ShadowOutput,renderShadowOutput,shadowWav} from '/src/renderer/accompaniment/shadowOutput';
const sr=48000;
const note=(i,q,d,p)=>({id:String(i),sourceId:String(i),occurrence:0,measure:'1',quarter:q,duration:d,pitches:[p],velocity:80});
export async function run(spec,Session){
 const {SequenceShadowFollower:Driver}=await import('/src/renderer/accompaniment/sequenceShadow');
 const solo=spec.staccato?Array.from({length:6},(_,i)=>note(i,i,1,69+i%2*2)):[note(0,0,4,69),note(1,4,2,71)];
 const accompaniment=Array.from({length:6},(_,i)=>note(i,i,1,57));
 const input=new AudioBuffer({sampleRate:sr,numberOfChannels:1,length:sr*3.25}),x=input.getChannelData(0);let seed=321;
 for(let i=0;i<x.length;i++){
  const t=i/sr;if(t>=3||t>=(spec.stop??Infinity)||(spec.gap&&t>=spec.gap[0]&&t<spec.gap[1]))continue;
  if(spec.staccato&&t%.5>.36)continue;
  let pitch=spec.staccato?69+(Math.floor(t/.5)%2)*2:t<2?69:71;
  let gain=spec.gain??.1;
  if(spec.fade)gain*=Math.max(.02,Math.min(1,(spec.fade[1]-t)/(spec.fade[1]-spec.fade[0])));
  const phase=2*Math.PI*440*2**((pitch-69)/12)*t;
  x[i]=gain*(Math.sin(phase)+.25*Math.sin(2*phase));
  if(spec.noise&&t>=spec.noise[0]&&t<spec.noise[1]){seed=(Math.imul(seed,1664525)+1013904223)>>>0;x[i]=.1*(2*seed/4294967296-1);}
 }
 const pcm=(await new OfflineAudioContext(1,1,sr).decodeAudioData(await shadowWav(input).arrayBuffer())).getChannelData(0);
 let now=0,next=0,seq=0;const ledger=new ShadowOutput(()=>now),follower=new Driver(solo,120,0,.3),cancels=[],states=[],observations=[];
 const session=new Session({get now(){return now;},schedule:(...a)=>ledger.schedule(...a),cancel:id=>{cancels.push({t:now-.3,id});ledger.cancel(id);},cancelAll:()=>{cancels.push({t:now-.3,id:'all'});ledger.cancelAll();}}, {score:{title:spec.id,bpm:120,duration:6,solo,accompaniment,parts:[],warnings:[]},bpm:120,startQuarter:0,startTime:.3,adaptive:true,evidenceGatedStarts:true,reattackOnRecovery:true,shadowFollowerFactory:()=>follower});
 for(now=0;now<3.55;now+=.01){
  while(next+4096<=pcm.length&&.3+(next+4096)/sr<=now+1e-9){
   const samples=pcm.slice(next,next+4096),available=.3+(next+4096)/sr;
   const rms=Math.sqrt(samples.reduce((s,x)=>s+x*x,0)/4096),shortRms=Math.sqrt(samples.slice(-480).reduce((s,x)=>s+x*x,0)/480);
   observations.push({t:available-.3,rms,shortRms});
   session.feed({samples,sampleRate:sr,sequence:seq++,firstSample:next,availableTime:available,centerTime:.3+(next+2048)/sr,rms,onset:false,discontinuity:!!spec.captureGap&&next>=24000});next+=960;
  }
  const state=session.tick();if(now>=.3)states.push({t:now-.3,...state,omitted:[...session.omitted],reattacks:[...session.reattacks]});
 }
 session.stop('test_end');
 const rendered=await renderShadowOutput(ledger.voices,3.55),out=rendered.getChannelData(0);let last=-1;for(let i=0;i<out.length;i++)if(Math.abs(out[i])>1e-5)last=i;
 const voices=ledger.voices.filter(v=>Math.min(v.off,v.cancelledAt??Infinity)>v.on);
 const counts={};for(const v of voices)counts[v.id]=(counts[v.id]??0)+1;
 const activeSeconds=voices.reduce((s,v)=>s+Math.min(v.off,v.cancelledAt??Infinity)-v.on,0);
 return {spec,observations,cancels,states,voices,activeSeconds,unique:new Set(voices.map(v=>v.id)).size,duplicates:Object.values(counts).filter(x=>x>1).length,events:follower.events,lastOutputAboveMinus100dBFS:last<0?null:last/sr-.3,renderSampleRate:sr,renderedSamples:out.length,stopDetection:spec.stop===undefined?null:{firstShortSilent:observations.find(o=>o.t>=spec.stop&&o.shortRms<.001)?.t,firstFullSilent:observations.find(o=>o.t>=spec.stop&&o.rms<.003)?.t,firstRecovery:states.find(s=>s.t>=spec.stop&&s.status==='recovering')?.t,firstCancel:cancels.find(c=>c.t>=spec.stop)?.t}};
}
