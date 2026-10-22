/* Raw mono acquisition on the audio clock. No microphone starts here. */
class PitchCapture extends AudioWorkletProcessor {
  constructor(options) {
    super(); this.frame=new Float32Array(Math.max(256,Math.min(16384,options.processorOptions?.fftSize || 2048))); this.position=0;this.count=0;this.hop=Math.max(128,Math.round(sampleRate/(options.processorOptions?.pollHz || 30)));this.previousRms=0;
  }
  process(inputs) {
    const input=inputs[0]?.[0];if(!input)return true;
    for(let i=0;i<input.length;i++){
      this.frame[this.position]=input[i];this.position=(this.position+1)%this.frame.length;this.count++;
      if(this.count>=this.frame.length && (this.count-this.frame.length)%this.hop===0){
        const frame=new Float32Array(this.frame.length);let sum=0;
        for(let j=0;j<frame.length;j++){frame[j]=this.frame[(this.position+j)%frame.length];sum+=frame[j]*frame[j];}
        const rms=Math.sqrt(sum/frame.length),onset=rms>.003 && rms>this.previousRms*1.6;
        this.previousRms=rms;
        this.port.postMessage({frame,rms,onset,time:currentTime+i/sampleRate},[frame.buffer]);
      }
    }
    return true;
  }
}
registerProcessor("score-pitch-capture",PitchCapture);
