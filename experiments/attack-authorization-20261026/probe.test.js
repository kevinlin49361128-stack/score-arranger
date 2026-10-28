import {it,expect} from 'vitest';
import fs from 'node:fs';
import {SequenceShadowFollower as Baseline} from './baseline';
import {SequenceShadowFollower as Candidate} from '../../src/renderer/accompaniment/sequenceShadow';
import {AccompanimentSession} from '../../src/renderer/accompaniment/session';
import {ShadowOutput} from '../../src/renderer/accompaniment/shadowOutput';
import {generate,specs} from '../phase-clock-20261026/runner.js';
const sourceDir='docs/attack-authorization-20261026',dir=process.env.AUTH_OUTPUT??sourceDir;fs.mkdirSync(dir,{recursive:true});
const note=(i,q,d,p)=>({id:String(i),sourceId:String(i),occurrence:0,measure:'1',quarter:q,duration:d,pitches:[p],velocity:80});
const dev=[{id:'clean'},...[20,40,60,80,100,160].map(ms=>({id:'transient'+ms,transient:ms/1000})),...[40,80,120].map(ms=>({id:'weak'+ms,ramp:ms/1000})),{id:'abruptStop',stop:1.75},{id:'midnoteSubdivisionStop',subdivision:true,stop:.49},{id:'subdivision_positive',subdivision:true}];
const lock=JSON.parse(fs.readFileSync(sourceDir+'/locked.json','utf8'));
function negative(spec){
 const solo=spec.subdivision?[note(0,0,4,69),note(1,4,2,71)]:[note(0,0,3,69),note(1,3,1,71),note(2,4,2,72)];
 const accompaniment=spec.subdivision?Array.from({length:6},(_,i)=>note(i,i,1,57)):solo;
 const pcm=new Float32Array(48000*3.25),tone=(p,t)=>Math.sin(2*Math.PI*440*2**((p-69)/12)*t)+.25*Math.sin(4*Math.PI*440*2**((p-69)/12)*t);
 for(let i=0;i<pcm.length;i++) {const t=i/48000;if(t>=3||t>=(spec.stop??Infinity))continue;let p=t<1.5?69:t<2?71:72;
 if(spec.transient&&t>=(spec.at??.75)&&t<(spec.at??.75)+spec.transient)p=71;
 let v=tone(p,t);if(spec.ramp&&t>=1.5&&t<1.5+spec.ramp){const mix=(t-1.5)/spec.ramp;v=(1-mix)*tone(69,t)+mix*tone(71,t);}
 if(spec.subdivision)v=tone(t<2?69:71,t);pcm[i]=Math.round(.1*Math.min(1,t/.01)*v*32767)/32768; }
 const truth=solo.map((n,i)=>({index:i,start:n.quarter*.5,nominalEnd:(n.quarter+n.duration)*.5,end:Math.min((n.quarter+n.duration)*.5,spec.stop??Infinity)})).filter(n=>n.end>n.start);
 return {pcm,solo,accompaniment,truth,spec};
}
const quantile=(a,p)=>a.length?[...a].sort((x,y)=>x-y)[Math.min(a.length-1,Math.floor(a.length*p))]:null;
function evaluate(Driver,input){
 const {pcm,solo,accompaniment,truth,spec}=input,start=.3;let now=0,next=0,seq=0;
 const driver=new Driver(solo,120,0,start,440),ledger=new ShadowOutput(()=>now);
 const score={title:spec.id,bpm:120,duration:solo.at(-1).quarter+solo.at(-1).duration,solo,accompaniment,parts:[],warnings:[]};
 const session=new AccompanimentSession({get now(){return now;},schedule:(...a)=>ledger.schedule(...a),cancel:id=>ledger.cancel(id),cancelAll:()=>ledger.cancelAll()},{score,bpm:120,startQuarter:0,startTime:start,adaptive:true,evidenceGatedStarts:true,reattackOnRecovery:true,shadowFollowerFactory:()=>driver});
 const positions=[],compute=[];let terminal=null;
 for(now=0;now<=start+pcm.length/48000;now+=.01){while(next+4096<=pcm.length&&start+(next+4096)/48000<=now+1e-9){
 const began=performance.now();session.feed({samples:pcm.slice(next,next+4096),sampleRate:48000,sequence:seq++,firstSample:next,availableTime:start+(next+4096)/48000,centerTime:start+(next+2048)/48000,rms:0,onset:false});compute.push(performance.now()-began);next+=960;}
 const state=session.tick(),t=now-start,n=truth.find(n=>t>=n.start&&t<n.end);
 if(n){const base=solo[n.index];let fraction=(t-n.start)/((n.nominalEnd??n.end)-n.start);
 if(n.curve){const k=Math.min(99,Math.max(0,n.curve.findIndex(x=>x>t)-1));fraction=(k+(t-n.curve[k])/(n.curve[k+1]-n.curve[k]))/100;}
 const q=base.quarter+base.duration*fraction;positions.push({t,q:state.quarter,expected:q,error:Math.abs(state.quarter-q),status:state.status});}
 if(!terminal&&['hold','ended'].includes(state.status))terminal={time:t,q:state.quarter,reason:state.reason};}
 session.stop();
 const voices=ledger.voices.filter(v=>Math.min(v.off,v.cancelledAt??Infinity)>v.on).map(v=>{const id=v.id.split(':').slice(1).join(':');const n=accompaniment.find(n=>n.id===id);return {id,quarter:n.quarter,on:v.on-start,off:Math.min(v.off,v.cancelledAt??Infinity)-start};});
 const expected=accompaniment.map(n=>{const tn=truth.find(t=>solo[t.index].quarter===n.quarter);return {id:n.id,on:tn?.start??n.quarter*.5};}).filter(n=>n.on<(spec.stop??Infinity));
 const falseAttacks=voices.filter(v=>spec.stop?v.on>=spec.stop:spec.transient?v.quarter===3&&v.on<1.5-.125:false);
 const signed=expected.flatMap(n=>{const v=voices.find(v=>v.id===n.id);return v?[v.on-n.on]:[];});
 const missing=expected.filter(n=>!voices.some(v=>v.id===n.id));
 const errors=positions.map(p=>p.error);let longest=0,streak=0;for(const p of positions){streak=p.error>.25?streak+.01:0;longest=Math.max(streak,longest);}
 return {id:spec.id,frames:seq,terminal,confirmed:driver.events.length,events:driver.events,proposals:driver.proposals??[],voices,falseAttacks,expectedEvents:expected.length,missing:missing.length,duplicate:voices.length-new Set(voices.map(v=>v.id)).size,
 onsetAbsP50:quantile(signed.map(Math.abs),.5),onsetAbsP95:quantile(signed.map(Math.abs),.95),onsetSignedP95:quantile(signed,.95),onsetOver125ms:signed.filter(x=>Math.abs(x)>.125).length,
 positionCount:positions.length,positionP50:quantile(errors,.5),positionP95:quantile(errors,.95),withinQuarter:errors.filter(x=>x<=.25).length,correctTracking:positions.filter(p=>p.status==='tracking'&&p.error<=.25).length,wrongBarFrames:errors.filter(x=>x>=4).length,longestOutsideQuarterSeconds:longest,
 reentry:spec.pause?driver.events.find(e=>e.index===16)?.confirmedAt-start-truth[16].start:null,computeP95:quantile(compute,.95),positions};
}
function tempo(spec){const g=generate(spec),view=new DataView(g.bytes.buffer,g.bytes.byteOffset,g.bytes.byteLength);const pcm=Float32Array.from({length:(g.bytes.length-44)/2},(_,i)=>view.getInt16(44+i*2,true)/32768);return {pcm,solo:g.notes,accompaniment:g.notes.map(n=>({...n,id:'a'+n.id})),truth:g.truth,spec};}
it('bounded causal PCM comparison, with frozen baseline and predeclared holdout',()=>{
 const phase=process.env.AUTH_PHASE??'baseline';
 const groups=[['development',dev.map(negative)],['regression',specs.map(tempo)]];
 if(phase==='held')groups.splice(0,groups.length,['held',lock.holdout.map(s=>s.transient?negative(s):tempo(s.amplitude?{id:s.id,bpm:Array.from({length:64},(_,i)=>120*(1+s.amplitude*Math.sin(2*Math.PI*i/s.period)))}:{id:s.id,bpm:Array.from({length:64},(_,i)=>s.bpmBlocks[Math.floor(i/16)])}))]);
 for(const [group,inputs]of groups){if(fs.existsSync(`${dir}/${phase}-${group}.json`))throw Error("Output already exists; set AUTH_OUTPUT to a fresh directory");const rows=[];for(const input of inputs){const drivers=phase==='baseline'?[['baseline',Baseline]]:phase==='held'?[['baseline',Baseline],['candidate',Candidate]]:[['candidate',Candidate]];
 for(const [name,Driver]of drivers){const result=evaluate(Driver,input);rows.push({version:name,...result});fs.writeFileSync(`${dir}/${phase}-${group}.json`,JSON.stringify(rows));console.log(group,input.spec.id,name,'false',result.falseAttacks.length,'missing',result.missing,'p95',result.positionP95,'onset',result.onsetAbsP95);expect(result.frames).toBeGreaterThan(0);}}
 }
});
