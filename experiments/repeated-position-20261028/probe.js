import {SequenceShadowFollower} from '/src/renderer/accompaniment/sequenceShadow';
import {AccompanimentSession} from '/src/renderer/accompaniment/session';
import {ShadowOutput,renderShadowOutput,shadowWav} from '/src/renderer/accompaniment/shadowOutput';
export async function run(spec,Driver=SequenceShadowFollower){
 const rate=48000,start=.3,pitches=[48,49,50,50,55,57,58,59],at=spec.at??.27,span=spec.span??.18;
 if(spec.distinct)pitches[3]=51;
 const truth=pitches.map((p,i)=>({index:i,start:i*.5,end:(i+1)*.5,pitch:p}));
 if(spec.kind==='accelerate'){truth[0].end=at;for(let i=1;i<truth.length;i++){truth[i].start=at+(i-1)*(spec.step??.5);truth[i].end=at+i*(spec.step??.5);}}
 if(spec.kind==='repeat')for(const t of truth)t.pitch=48;
 const notes=truth.map(n=>({id:String(n.index),sourceId:String(n.index),occurrence:0,measure:String(1+(n.index/4|0)),quarter:n.index,duration:1,pitches:[n.pitch],velocity:80}));
 const source=new AudioBuffer({sampleRate:rate,numberOfChannels:1,length:Math.ceil((truth.at(-1).end+.2)*rate)}),pcm=source.getChannelData(0);let phase=0;
 for(const n of truth)for(let i=Math.round(n.start*rate);i<Math.round(n.end*rate);i++){const t=i/rate,dt=t-n.start,remain=n.end-t;let pitch=n.pitch;if(spec.kind==='intrusion'&&t>=at&&t<at+span)pitch=49;const hz=spec.a4*2**((pitch-69)/12)*2**((12*Math.sin(2*Math.PI*5.7*t))/1200);phase+=2*Math.PI*hz/rate;const gain=remain<.028?0:Math.max(0,Math.min(1,dt/.008,(remain-.028)/.008));pcm[i]=.08*gain*(Math.sin(phase)+.35*Math.sin(2*phase));}
 const decoded=await new OfflineAudioContext(1,1,rate).decodeAudioData(await shadowWav(source).arrayBuffer()),x=decoded.getChannelData(0);
 const f=new Driver(notes,120,0,start,spec.a4);let now=0,next=0,sequence=0;const ledger=new ShadowOutput(()=>now),scheduled=[],trace=[];
 const score={title:spec.id,bpm:120,duration:8,solo:notes,accompaniment:notes.map(n=>({...n,id:'a'+n.id})),parts:[],warnings:[]};
 const session=new AccompanimentSession({get now(){return now;},schedule:(...args)=>{scheduled.push({at:now,args});ledger.schedule(...args)},cancel:id=>ledger.cancel(id),cancelAll:()=>ledger.cancelAll()},{score,bpm:120,startQuarter:0,startTime:start,adaptive:true,evidenceGatedStarts:true,reattackOnRecovery:true,shadowFollowerFactory:()=>f});
 for(now=0;now<start+x.length/rate;now+=.01){while(next+4096<=x.length&&start+(next+4096)/rate<=now){const available=start+(next+4096)/rate;session.feed({samples:x.slice(next,next+4096),sampleRate:rate,sequence:sequence++,firstSample:next,availableTime:available,centerTime:start+(next+2048)/rate,rms:0,onset:false});trace.push({t:available-start,beam:f.beam.map(h=>({...h,entered:h.entered-start})),pending:f.pending,confirmations:f.confirmations,cursor:f.cursor,deferred:f.deferred,state:{...f.current}});next+=960;}session.tick();}session.stop();
 const rendered=[];for(const voice of ledger.voices){const buffer=await renderShadowOutput([voice],start+x.length/rate,spec.a4),s=buffer.getChannelData(0);let first=-1,last=-1,peak=0;for(let i=0;i<s.length;i++){peak=Math.max(peak,Math.abs(s[i]));if(Math.abs(s[i])>1e-6){if(first<0)first=i;last=i;}}rendered.push({id:voice.id,first:first<0?null:first/rate-start,last:last<0?null:last/rate-start,peak});}
 return {spec,truth,trace,events:f.events,proposals:f.proposals,scheduled,voices:ledger.voices,rendered};
}
