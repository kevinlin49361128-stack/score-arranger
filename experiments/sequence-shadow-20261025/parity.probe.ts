import {it,expect} from 'vitest';
import {readFileSync,writeFileSync} from 'node:fs';
import {sequenceEvidence,SequenceShadowFollower} from '../../src/renderer/accompaniment/sequenceShadow';
it('matches Python feature vectors and replays frozen held-out PCM',()=>{
 const refs=JSON.parse(readFileSync('experiments/sequence-shadow-20261025/artifacts/feature-reference.json','utf8'));
 let maxError=0;for(const r of refs){const x=Float32Array.from({length:4096},(_,i)=>.1*Math.sin(2*Math.PI*r.hz*i/48000));const v=sequenceEvidence(x);v.evidence.forEach((e,i)=>maxError=Math.max(maxError,Math.abs(e-r.evidence[i])));}expect(maxError).toBeLessThan(.00003);
 const dir='experiments/sequence-follow-20261025/artifacts/v6/';const fixture=JSON.parse(readFileSync(dir+'holdout.json','utf8'));const bytes=readFileSync(dir+'holdout.f32');const pcm=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
 const notes=fixture.notes.map((n:any,i:number)=>({...n,id:String(i),sourceId:String(i),measure:String(i/4|0),occurrence:0,velocity:80}));const follower=new SequenceShadowFollower(notes,fixture.bpm,0,0);let state;let maxCompute=0;
 for(let first=0,sequence=0;first+4096<=pcm.length;first+=960,sequence++){const t=performance.now();state=follower.update({samples:pcm.slice(first,first+4096),sampleRate:48000,sequence,firstSample:first,availableTime:(first+4096)/48000,centerTime:(first+2048)/48000,rms:0,onset:false});maxCompute=Math.max(maxCompute,performance.now()-t);}
 const confirmed=follower.events.filter(e=>notes[e.index].performed&&e.available>=notes[e.index].onset&&e.available<=notes[e.index].end+.15);
 writeFileSync('docs/sequence-shadow-20261025/parity.json',JSON.stringify({maxError,maxCompute,confirmed:confirmed.length,events:follower.events,state},null,2));expect(confirmed).toHaveLength(63);expect(follower.events).toHaveLength(63);
},60000);
