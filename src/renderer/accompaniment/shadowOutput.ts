import { safeTuning } from "../utils/tuning";
/** Records what would actually survive scheduler cancellation, never opens a device. */
export interface ShadowVoice {id:string;pitches:number[];on:number;off:number;velocity:number;sustainVelocity?:number;cancelledAt?:number}
export class ShadowOutput {
 readonly voices:ShadowVoice[]=[];
 private active=new Map<string,ShadowVoice>();
 constructor(private now:()=>number){}
 schedule(id:string,pitches:number[],on:number,off:number,velocity:number,sustainVelocity?:number):void {
  if((sustainVelocity!==undefined&&(!Number.isFinite(sustainVelocity)||sustainVelocity<0||sustainVelocity>127))||!Number.isFinite(on)||!Number.isFinite(off)||on<0||off<=on||!Number.isFinite(velocity)||velocity<0||velocity>127||pitches.some(p=>!Number.isInteger(p)||p<0||p>127))throw Error("無效的離線伴奏事件");
  if(this.active.has(id))throw Error("請先撤回舊的影子事件");
  const voice={id,pitches:[...pitches],on,off,velocity,sustainVelocity};this.voices.push(voice);this.active.set(id,voice);
 }
 cancel(id:string):void {const voice=this.active.get(id);if(voice){voice.cancelledAt=this.now();this.active.delete(id);}}
 cancelAll():void {for(const id of [...this.active.keys()])this.cancel(id);}
 get activeCount():number{return this.active.size;}
}
/** Same triangle/envelope parameters as AccompanimentAudio; no realtime context. */
export async function renderShadowOutput(voices:readonly ShadowVoice[],duration:number,a4=440):Promise<AudioBuffer>{
 if(!Number.isFinite(duration)||duration<=0||duration>180)throw Error("離線預聽限三分鐘");
 const context=new OfflineAudioContext(1,Math.ceil((duration+.05)*48000),48000);
 for(const note of voices){
  const off=Math.min(note.off,note.cancelledAt??Infinity,duration);
  if(off<=note.on||!note.pitches.length)continue;
  for(const pitch of note.pitches){
   const oscillator=context.createOscillator(),gain=context.createGain();oscillator.type="triangle";oscillator.frequency.setValueAtTime(safeTuning(a4)*2**((pitch-69)/12),note.on);
   const attack=Math.min(.008,(note.off-note.on)/4),release=Math.min(.035,(note.off-note.on)/4),level=.14*note.velocity/127/Math.sqrt(note.pitches.length);
   gain.gain.setValueAtTime(0,note.on);gain.gain.linearRampToValueAtTime(level,note.on+attack);const sustain=note.sustainVelocity===undefined?level*.8:.14*note.sustainVelocity/127/Math.sqrt(note.pitches.length);if(note.sustainVelocity!==undefined)gain.gain.linearRampToValueAtTime(sustain,note.on+Math.min(.06,(note.off-note.on)/2));gain.gain.setValueAtTime(sustain,note.off-release);gain.gain.linearRampToValueAtTime(0,note.off);
   if(off<note.off){gain.gain.cancelScheduledValues(off);if(off<note.on+attack)gain.gain.linearRampToValueAtTime(level*(off-note.on)/attack,off);else if(off>note.off-release)gain.gain.linearRampToValueAtTime(sustain*(note.off-off)/release,off);gain.gain.setValueAtTime(0,off);}
   oscillator.connect(gain).connect(context.destination);oscillator.start(note.on);oscillator.stop(off+.005);
  }
 }
 return context.startRendering();
}
export function shadowWav(buffer:AudioBuffer):Blob {
 const samples=buffer.getChannelData(0),bytes=new ArrayBuffer(44+samples.length*2),view=new DataView(bytes);
 const text=(at:number,s:string)=>{for(let i=0;i<s.length;i++)view.setUint8(at+i,s.charCodeAt(i));};
 text(0,"RIFF");view.setUint32(4,bytes.byteLength-8,true);text(8,"WAVEfmt ");view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,buffer.sampleRate,true);view.setUint32(28,buffer.sampleRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,"data");view.setUint32(40,samples.length*2,true);
 samples.forEach((s,i)=>{view.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,s))*32767),true);});return new Blob([bytes],{type:"audio/wav"});
}
