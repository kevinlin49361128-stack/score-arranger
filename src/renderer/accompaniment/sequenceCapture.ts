import {readFrame,type AudioFrame} from './audio';
/** Native capture windows -> causal experimental windows. No device access/storage.
 * Capture runs at 48 kHz (the browser AudioContext handles its device conversion).
 * Gaps require a NEW adapter/transport epoch; never synthesize missing samples. */
export class SequenceCaptureAdapter {
 readonly startTime:number;
 private origin:number;
 private sequence=-1;
 private first=-1;
 private end=-1;
 private pending=new Float32Array(0);
 private emitted=0;
 private next=0;
 constructor(startTime:number){
  if(!Number.isFinite(startTime)||startTime<0)throw Error('收音起點無效');
  this.origin=Math.ceil(startTime*48000);this.startTime=this.origin/48000;
 }
 push(value:AudioFrame):AudioFrame[]{
  const frame=readFrame(value,48000);
  if(!frame||frame.discontinuity||frame.sourceGap||frame.sequence!==this.sequence+1||
   (this.first>=0&&frame.firstSample!==this.first+960))throw Error('實驗收音格式或連續性改變，請停止後重新開始');
  if(this.first<0&&frame.firstSample>this.origin)throw Error("錯過收音起點，請重新開始");
  this.sequence=frame.sequence;this.first=frame.firstSample;
  const begin=Math.max(frame.firstSample,this.end,this.origin),end=frame.firstSample+2048;
  this.end=end;
  if(end<=begin)return [];
  const chunk=frame.samples.subarray(begin-frame.firstSample);
  const merged=new Float32Array(this.pending.length+chunk.length);merged.set(this.pending);merged.set(chunk,this.pending.length);this.pending=merged;
  const frames:AudioFrame[]=[];
  while(this.pending.length>=4096){
   const samples=this.pending.slice(0,4096);
   frames.push({samples,sampleRate:48000,sequence:this.emitted++,firstSample:this.next,
    availableTime:this.startTime+(this.next+4096)/48000,centerTime:this.startTime+(this.next+2048)/48000,
    rms:Math.sqrt(samples.reduce((s,x)=>s+x*x,0)/4096),onset:false});
   this.next+=960;this.pending=this.pending.slice(960);
  }
  return frames;
 }
}
