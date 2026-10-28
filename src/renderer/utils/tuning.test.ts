import { afterEach, expect, it, vi } from 'vitest';
import { midiHz, frequencyMidi, safeTuning } from './tuning';
import { tuning } from '../timbre/tuner';
import { pitchHz } from '../timbre/analysis';
import { OpenStringsGate } from '../timbre/handsFree';
import { SequenceShadowFollower } from '../accompaniment/sequenceShadow';
import { setTuningHz } from '../stores/playbackPrefsStore';
import type { TimbreLiveSample } from '../timbre/liveMicrophone';
const sample=(hz:number):TimbreLiveSample=>({time:1,sampleRate:48000,hz,midi:69,cents:0,clarity:.99,rms:.2,peak:.3,rmsDbfs:-14,peakDbfs:-10,clipped:false,silent:false,recordingSeconds:0});
afterEach(()=>{vi.unstubAllGlobals();setTuningHz(440);});
for(const a4 of [415,440,442]) {
 it(`A4=${a4}: exact reference, full register, tuner and unordered strings`,()=>{
  setTuningHz(a4);
  expect(pitchHz('A4',a4)).toBe(a4);
  for(const midi of [48,55,62,69,76,84,96])expect(frequencyMidi(midiHz(midi,a4),a4)).toBeCloseTo(midi,10);
  for(const [pitch,midi] of [['G3',55],['D4',62],['A4',69],['E5',76]] as const){
   const hz=midiHz(midi,a4), result=tuning(sample(hz),true,'auto',a4);
   expect(result.pitch).toBe(pitch);expect(result.cents).toBeCloseTo(0,9);
   const gate=new OpenStringsGate(0,0);expect(gate.step(0,sample(hz)).action).toBe('start');expect(gate.currentItem?.pitch).toBe(pitch);
  }
 });
 it(`A4=${a4}: causal sequence input uses reference without rewriting MIDI`,()=>{
  setTuningHz(a4);const notes=[69,71].map((m,i)=>({id:String(i),sourceId:String(i),occurrence:0,measure:'1',quarter:i,duration:1,pitches:[m],velocity:80}));
  const follower=new SequenceShadowFollower(notes,120,0,0);
  for(let i=0;i<40;i++){const first=i*960;const samples=Float32Array.from({length:4096},(_,j)=>{const t=(first+j)/48000;return .1*Math.sin(2*Math.PI*midiHz(t<.5?69:71,a4)*t);});follower.update({samples,sequence:i,firstSample:first,sampleRate:48000,availableTime:(first+4096)/48000,centerTime:(first+2048)/48000,rms:.07,onset:false});}
  expect(follower.events.map(e=>e.index)).toEqual([0,1]);expect(notes.map(n=>n.pitches[0])).toEqual([69,71]);
 });
}
it('415 is an exact frequency ratio, not a semitone transpose; invalid references fall back',()=>{expect(midiHz(69,415)).not.toBeCloseTo(midiHz(68),2);for(const n of [NaN,Infinity,0,999])expect(safeTuning(n)).toBe(440);});
it('active path veto prevents changing the setting',()=>{const target=new EventTarget();vi.stubGlobal('window',target);const guard=(e:Event)=>e.preventDefault();target.addEventListener('sa:request-tuning-change',guard);expect(setTuningHz(415)).toBe(false);target.removeEventListener('sa:request-tuning-change',guard);expect(setTuningHz(415)).toBe(true);});
