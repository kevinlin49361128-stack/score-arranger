import {SequenceShadowFollower} from '/src/renderer/accompaniment/sequenceShadow';
import {AccompanimentSession} from '/src/renderer/accompaniment/session';
import {ShadowOutput} from '/src/renderer/accompaniment/shadowOutput';
const rate=48000,seed=20261026;
function random(){let x=seed;return()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x/4294967296;};}
const rng=random(),jitter=Array.from({length:64},()=>.8+.4*rng());
export const specs=[
 {id:'fixed',bpm:Array(64).fill(120)},
 {id:'wobble10',bpm:Array.from({length:64},(_,i)=>120*(1+.1*Math.sin(2*Math.PI*i/8)))},
 {id:'wobble25',bpm:Array.from({length:64},(_,i)=>120*(1+.25*Math.sin(2*Math.PI*i/4)))},
 {id:'ramp',bpm:Array.from({length:64},(_,i)=>90+60*(i<32?i/31:(63-i)/31))},
 {id:'step',bpm:Array.from({length:64},(_,i)=>i<16?120:i<32?168:i<48?84:120)},
 {id:'pause',bpm:Array(64).fill(120),pause:2},
 {id:'holdout_seed20261026',bpm:jitter.map(x=>120*x),holdout:true},
 {id:'continuous10',bpm:Array(64).fill(120),continuous:{amplitude:.1,period:8}},
 {id:'continuous25',bpm:Array(64).fill(120),continuous:{amplitude:.25,period:4}},
];
function wav(pcm){const bytes=new Uint8Array(44+pcm.length*2),d=new DataView(bytes.buffer);const s=(o,t)=>[...t].forEach((c,i)=>d.setUint8(o+i,c.charCodeAt(0)));s(0,'RIFF');d.setUint32(4,bytes.length-8,true);s(8,'WAVE');s(12,'fmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,rate,true);d.setUint32(28,rate*2,true);d.setUint16(32,2,true);d.setUint16(34,16,true);s(36,'data');d.setUint32(40,pcm.length*2,true);pcm.forEach((v,i)=>d.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,v))*32767),true));return bytes;}
const pitches=[69,72,71,76,74,67,73,79,71,74,69,78,76,72,67,74];
export function generate(spec){
 const notes=Array.from({length:64},(_,i)=>({id:`n${i}`,sourceId:`n${i}`,occurrence:0,measure:String(1+(i/4|0)),quarter:i,duration:1,pitches:[pitches[i%16]],velocity:80}));
 const truth=[];let t=0;for(let i=0;i<64;i++){if(i===16)t+=spec.pause??0;let duration=60/spec.bpm[i],curve=null;if(spec.continuous){curve=[t];for(let k=0;k<100;k++){const q=i+(k+.5)/100,b=120*(1+spec.continuous.amplitude*Math.sin(2*Math.PI*q/spec.continuous.period));curve.push(curve.at(-1)+.01*60/b);}duration=curve.at(-1)-t;}truth.push({index:i,start:t,end:t+duration,curve});t+=duration;}
 const pcm=new Float32Array(Math.ceil((t+.15)*rate));truth.forEach((n,i)=>{const hz=440*2**((notes[i].pitches[0]-69)/12),start=Math.round(n.start*rate),end=Math.round(n.end*rate);let phase=0;for(let j=start;j<end;j++){const dt=(j-start)/rate;phase+=2*Math.PI*hz*(1+.0015*Math.sin(2*Math.PI*5*dt))/rate;pcm[j]=.12*Math.min(1,dt/.01,(end-j)/rate/.015)*(Math.sin(phase)+.25*Math.sin(2*phase)+.12*Math.sin(3*phase));}});
 const dry=pcm.slice();for(let i=2880;i<pcm.length;i++)pcm[i]+=.06*dry[i-1920]+.03*dry[i-2880];
 return {bytes:wav(pcm),truth,notes,duration:t};
}
const quantile=(a,q)=>{if(!a.length)return null;const b=[...a].sort((a,b)=>a-b);return b[Math.min(b.length-1,Math.floor(q*b.length))];};
export async function run(bytes,notes,bpm,truth=null,Driver=SequenceShadowFollower,Session=AccompanimentSession){
 // Only decoded PCM and static score + initial BPM enter the causal driver.
 const decoder=new OfflineAudioContext(1,1,rate),buffer=await decoder.decodeAudioData(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)),pcm=buffer.getChannelData(0);
 const start=.3;let now=0,next=0,seq=0;const ledger=new ShadowOutput(()=>now),follower=new Driver(notes,bpm,0,start);
 const score={title:'tempo stress',bpm,duration:notes.at(-1).quarter+notes.at(-1).duration,solo:notes,accompaniment:notes.map(n=>({...n,id:'a'+n.id})),parts:[],warnings:[]};
 const audio={get now(){return now;},schedule:(...a)=>ledger.schedule(...a),cancel:k=>ledger.cancel(k),cancelAll:()=>ledger.cancelAll()};
 const session=new Session(audio,{score,bpm,startQuarter:0,startTime:start,adaptive:true,evidenceGatedStarts:true,reattackOnRecovery:true,shadowFollowerFactory:()=>follower});
 const frames=[],compute=[];let terminal=null;const wall=performance.now();
 for(now=0;now<=start+pcm.length/rate;now+=.01){
  while(next+4096<=pcm.length&&start+(next+4096)/rate<=now+1e-9){
   const available=start+(next+4096)/rate,samples=pcm.slice(next,next+4096),began=performance.now();session.feed({samples,sampleRate:rate,sequence:seq++,firstSample:next,availableTime:available,centerTime:start+(next+2048)/rate,rms:0,onset:false});compute.push(performance.now()-began);next+=960;
  }
  const state=session.tick();if(now>=start){let expected=null;if(truth){const time=now-start;const n=truth.find(n=>time>=n.start&&time<n.end);expected=n?n.index+(n.curve?(()=>{const k=Math.min(99,Math.max(0,n.curve.findIndex(x=>x>time)-1));return (k+(time-n.curve[k])/(n.curve[k+1]-n.curve[k]))/100;})():(time-n.start)/(n.end-n.start)):time<truth[0].start?0:time>=truth.at(-1).end?64:16;}
   frames.push({time:now-start,q:state.quarter,status:state.status,expected,error:expected===null?null:Math.abs(state.quarter-expected)});}
  if(!terminal&&['hold','ended'].includes(state.status))terminal={time:now-start,q:state.quarter,reason:state.reason,status:state.status};
 }
 const elapsed=performance.now()-wall;session.stop('test_end');
 const valid=ledger.voices.filter(v=>Math.min(v.off,v.cancelledAt??Infinity)>v.on),counts={};for(const v of valid)counts[v.id]=(counts[v.id]??0)+1;
 const evaluated=truth?frames.filter(f=>f.time<truth.at(-1).end):[],errors=evaluated.map(f=>f.error),tracking=evaluated.filter(f=>f.status==='tracking');
 const events=follower.events.map(e=>({...e,sourceEntry:e.hypothesisEnteredAt-start,sourceConfirmed:e.confirmedAt-start,confirmationDelay:truth?e.confirmedAt-start-truth[e.index].start:null}));
 const output={inputSeconds:pcm.length/rate,frames:seq,terminal,finalQuarter:session.snapshot.quarter,confirmed:events.length,unconfirmed:truth?64-events.length:null,duplicateOccurrences:Object.values(counts).filter(x=>x>1).length,soundedUnique:Object.keys(counts).length,unsounded:truth?64-Object.keys(counts).length:null,
  evaluatedFrames:evaluated.length,p50QuarterError:quantile(errors,.5),p95QuarterError:quantile(errors,.95),withinQuarter25:errors.length?errors.filter(x=>x<=.25).length/errors.length:null,maxQuarterError:quantile(errors,1),atLeastOneBarErrorFrames:errors.filter(x=>x>=4).length,
  trackingFraction:evaluated.length?tracking.length/evaluated.length:null,p95TrackingQuarterError:quantile(tracking.map(x=>x.error),.95),confirmationDelayP50:quantile(events.slice(1).map(x=>x.confirmationDelay).filter(x=>x!==null),.5),confirmationDelayP95:quantile(events.slice(1).map(x=>x.confirmationDelay).filter(x=>x!==null),.95),
  computeP50Ms:quantile(compute,.5),computeP95Ms:quantile(compute,.95),wallMs:elapsed,events,positions:frames,voices:ledger.voices};
 if(truth){output.firstLargeError=evaluated.find(f=>f.error>=1)??null;output.reentry16=truth[16].start>truth[15].end+.5?events.find(e=>e.index===16)?.confirmationDelay??null:null;}
 return output;
}
