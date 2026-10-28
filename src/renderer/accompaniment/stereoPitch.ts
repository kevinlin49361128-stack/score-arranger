import type { PitchDetector } from 'pitchy';
export interface ChannelPitch { channel:number; frequency:number; clarity:number; rms:number }
/** Independent channel evidence only: never average phase-sensitive PCM, fold
 * octaves, or use the expected score to choose a channel. Experimental file path. */
export function selectStereoPitch(candidates: readonly ChannelPitch[]): ChannelPitch | null {
  const valid=candidates.filter(p=>Number.isFinite(p.frequency)&&p.frequency>=30&&p.frequency<=5000&&p.clarity>=.85&&p.rms>=.003);
  if(!valid.length)return null;
  const sorted=[...valid].sort((a,b)=>b.clarity-a.clarity);
  if(sorted.length===1)return sorted[0];
  const [best,other]=sorted;
  const distance=Math.abs(12*Math.log2(best.frequency/other.frequency));
  if(distance<=.6)return best;
  // Harmonic-related disagreement is plausible only when an independently
  // observed channel has decisively stronger periodicity. Equal evidence holds.
  const ratio=Math.max(best.frequency,other.frequency)/Math.min(best.frequency,other.frequency);
  const harmonic=[2,3,4].some(n=>Math.abs(12*Math.log2(ratio/n))<.4);
  return harmonic&&best.clarity-other.clarity>=.05?best:null;
}
export function channelPitch(samples:Float32Array,rate:number,channel:number,detector:PitchDetector<Float32Array<ArrayBuffer>>):ChannelPitch {
  let energy=0;for(const sample of samples){if(!Number.isFinite(sample))return {channel,frequency:0,clarity:0,rms:0};energy+=sample*sample;}
  const [frequency,clarity]=detector.findPitch(samples,rate);
  return {channel,frequency,clarity,rms:Math.sqrt(energy/samples.length)};
}
