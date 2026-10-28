import {describe,it,expect} from 'vitest';
import {SequenceShadowFollower,sequenceEvidence} from './sequenceShadow';
import type {AudioFrame} from './audio';
const note=(pitch:number,quarter=0)=>({id:String(quarter),sourceId:String(quarter),occurrence:0,measure:'1',quarter,duration:1,pitches:[pitch],velocity:80});
const pcm=(hz:number,first=0)=>Float32Array.from({length:4096},(_,i)=>.1*Math.sin(2*Math.PI*hz*(i+first)/48000));
const frame=(samples:Float32Array,sequence:number):AudioFrame=>({samples,sequence,firstSample:sequence*960,sampleRate:48000,availableTime:(sequence*960+4096)/48000,centerTime:(sequence*960+2048)/48000,rms:.07,onset:false});
describe('隔離多候選檔案跟奏',()=>{
 it('keeps fundamental among harmonic candidates without future samples',()=>{const x=pcm(196);const a=sequenceEvidence(x);expect(a.evidence.map((value,index)=>({value,pitch:index+48})).sort((a,b)=>b.value-a.value).slice(0,5).map(x=>x.pitch)).toContain(55);expect(sequenceEvidence(x)).toEqual(a);});
 it('rejects silence, invalid samples and unsupported references',()=>{expect(sequenceEvidence(new Float32Array(4096)).rms).toBe(0);expect(()=>sequenceEvidence(new Float32Array(3))).toThrow();expect(()=>new SequenceShadowFollower([{...note(60),pitches:[]}],120,0,0)).toThrow();});
 it('does not force an off-score tone into the only score note',()=>{const f=new SequenceShadowFollower([note(60)],120,0,0);for(let i=0;i<30;i++)f.update(frame(pcm(740,i*960),i));expect(f.events).toHaveLength(0);});
 it('stops at reference boundary and cannot resume after capture gaps',()=>{const f=new SequenceShadowFollower([note(69)],120,0,0);for(let i=0;i<40;i++)f.update(frame(pcm(440,i*960),i));expect(f.tick(1).status).toBe('ended');const g=new SequenceShadowFollower([note(69)],120,0,0);expect(g.tick(.2).status).toBe('hold');expect(g.update(frame(pcm(440),0)).status).toBe('hold');});
 it('waits for next attack at the boundary and rejects inconsistent sample clocks',()=>{const f=new SequenceShadowFollower([note(69),note(71,1)],120,0,0);for(let i=0;i<20;i++)f.update(frame(pcm(440,i*960),i));expect(f.tick(.51).status).toBe('coast');for(let i=20;i<29;i++)f.update(frame(pcm(440,i*960),i));expect(f.tick(.66).status).toBe('recovering');const g=new SequenceShadowFollower([note(69)],120,0,0);expect(g.update({...frame(pcm(440),0),availableTime:4}).status).toBe('hold');});
 it('rejects out-of-order frames and requires a fresh instance for seek',()=>{const f=new SequenceShadowFollower([note(69),note(71,1)],120,0,0);f.update(frame(pcm(440),0));expect(f.update(frame(pcm(440),0)).status).toBe('hold');const seek=new SequenceShadowFollower([note(69),note(71,1)],120,1,0);expect(seek.update(frame(pcm(494),0)).quarter).toBeGreaterThanOrEqual(1);});
});
