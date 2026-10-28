/* Offline causal candidate probe, existing Pitchy only. No product configuration changes. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { PitchDetector } from 'pitchy';
const output=process.env.SCORE_PITCH_OUTPUT;
if(!output||fs.existsSync(output))throw Error('Set SCORE_PITCH_OUTPUT to a new directory');
fs.mkdirSync(output,{recursive:true});
const modes=[{name:'baseline',size:2048,k:.9},{name:'earlier_peak',size:2048,k:.8},{name:'long_window',size:4096,k:.9}];
function pcm(file){const b=fs.readFileSync(file);return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));}
function wav(file){const b=fs.readFileSync(file);let channels=0,rate=0,offset=12,values;
 while(offset+8<b.length){const n=b.readUInt32LE(offset+4),tag=b.toString('ascii',offset,offset+4);
 if(tag==='fmt '){if(b.readUInt16LE(offset+8)!==1||b.readUInt16LE(offset+22)!==16)throw Error('Unsupported WAV');channels=b.readUInt16LE(offset+10);rate=b.readUInt32LE(offset+12);}
 if(tag==='data'){values=new Float32Array(n/2/channels);for(let i=0;i<values.length;i++)for(let c=0;c<channels;c++)values[i]+=b.readInt16LE(offset+8+(i*channels+c)*2)/32768/channels;break;}offset+=8+n+(n%2);}
 return {values,rate};}
function analyze(values,rate,start,end){const results=[];
 for(const mode of modes){const detector=PitchDetector.forFloat32Array(mode.size);detector.clarityThreshold=mode.k;const frames=[];
 for(let last=Math.max(mode.size,Math.ceil(start*rate));last<=Math.min(values.length,end*rate);last+=Math.round(.02*rate)){
 const samples=values.slice(last-mode.size,last);let power=0;for(const v of samples)power+=v*v;const rms=Math.sqrt(power/mode.size);
 const [hz,clarity]=detector.findPitch(samples,rate),midi=hz>0?69+12*Math.log2(hz/440):null;
 frames.push({time:last/rate,center:(last-mode.size/2)/rate,midi,clarity,rms,accepted:midi!==null&&clarity>=.85&&rms>=.003});}
 results.push({mode:mode.name,window:mode.size,peakSelectionK:mode.k,acceptanceClarity:.85,frames});}return results;}
const rows=[];
// Configuration above is fixed before reading the independent G3/E5 and movement6.
for(const [pitch,midi] of [['A4',69],['G3',55],['E5',76]]){
 const file=`src/renderer/timbre/reference-audio/LLVln_ArcoVib_${pitch}_p.wav`,{values,rate}=wav(file);
 const analysis=analyze(values,rate,2,7).map(result=>{
 const valid=result.frames.filter(f=>f.accepted),errors=valid.map(f=>Math.abs(f.midi-midi)*100).sort((a,b)=>a-b);
 return {...result,summary:{totalFrames:result.frames.length,acceptedFrames:valid.length,within60Cents:errors.filter(e=>e<=60).length,octaveErrors:errors.filter(e=>Math.abs(e-1200)<60||Math.abs(e-2400)<60).length,medianAbsoluteCents:errors[Math.floor(errors.length*.5)],p95AbsoluteCents:errors[Math.floor(errors.length*.95)]}};});
 rows.push({source:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),kind:'unmodified real isolated-note recording',reference:'source filename pitch; no reviewed onset truth',holdout:pitch!=='A4',seconds:5,analysis});
}
for(const movement of [2,6]){
 const file=`experiments/matchmaker-20261023/artifacts/mov${movement}-48k.f32`,values=pcm(file),end=movement===2?20:12;
 const analysis=analyze(values,48000,0,end);
 // Evaluation-only approximate labels loaded AFTER every candidate prediction.
 const estimated=JSON.parse(fs.readFileSync(`test-data/real-classical-20261023/follow-mov${movement}.json`,'utf8'));
 const events=estimated.notes.filter(n=>n.start<end).map(n=>{
 const candidates=analysis.map(a=>{
 const frames=a.frames.filter(f=>f.center>=n.start&&f.center<n.end),valid=frames.filter(f=>f.accepted);
 const histogram={};for(const f of valid){const p=Math.round(f.midi);histogram[p]=(histogram[p]||0)+1;}
 const dominant=Object.entries(histogram).sort((a,b)=>b[1]-a[1])[0];const difference=dominant?Number(dominant[0])-n.midi:null;
 return {mode:a.mode,frames:frames.length,accepted:valid.length,dominantMidi:dominant?Number(dominant[0]):null,histogram,diagnostic:difference===null?'missing_evidence':Math.abs(difference)<=0?'estimated_pitch_agreement':[12,24,36].includes(Math.abs(difference))?'octave_disagreement':'other_pitch_disagreement',firstSupportingTime:valid.find(f=>Math.abs(f.midi-n.midi)<.6)?.time??null};});
 return {estimated:n,candidates};});
 rows.push({source:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),kind:'natural performance',holdout:movement===6,seconds:end,reference:'estimated dataset alignment, NOT reviewed truth; diagnostics not accuracy',analysis,events});
}
fs.writeFileSync(`${output}/results.json`,JSON.stringify({modes,physicalMicrophone:false,productChanged:false,rows},null,2));
console.log(JSON.stringify(rows.map(r=>({source:r.source,holdout:r.holdout,analysis:r.analysis.map(a=>({mode:a.mode,summary:a.summary??{frames:a.frames.length,belowViolinRange:a.frames.filter(f=>f.accepted&&f.midi<54.4).length}}))})),null,2));
