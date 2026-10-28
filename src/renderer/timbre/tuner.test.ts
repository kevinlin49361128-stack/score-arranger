import { expect, it } from "vitest";
import { tuning } from "./tuner";
import { pitchHz } from "./analysis";
import type { TimbreLiveSample } from "./liveMicrophone";
const sample = (hz: number, patch: Partial<TimbreLiveSample> = {}): TimbreLiveSample => ({time:1,sampleRate:48000,hz,midi:69,cents:0,clarity:.99,rms:.2,peak:.3,rmsDbfs:-14,peakDbfs:-10,clipped:false,silent:false,recordingSeconds:0,...patch});
it("四空弦辨識及調高／調低方向不反轉", () => {
 for (const pitch of ["G3","D4","A4","E5"]) for (const cents of [-30,0,30]) {
  const result=tuning(sample(pitchHz(pitch)*2**(cents/1200)),true);
  expect(result.pitch).toBe(pitch);expect(result.cents).toBeCloseTo(cents);expect(result.direction).toBe(cents<0?"up":cents>0?"down":"center");
 }
});
it("容許準音範圍、指定目標，不把八度與遠音當成細調",()=>{
 expect(tuning(sample(440*2**(4.9/1200)),true).direction).toBe("center");
 expect(tuning(sample(440*2**(5.1/1200)),true).direction).toBe("down");
 expect(tuning(sample(740),true,"F#5").pitch).toBe("F#5");
 for(const hz of [880,110,800])expect(tuning(sample(hz),true).cents).toBeNull();
 expect(tuning(sample(440),true,"invalid").cents).toBeNull();
});
it("關閉、靜音、削波、低信心與無效基頻不給方向",()=>{
 expect(tuning(sample(440),false).cents).toBeNull();expect(tuning(null,true).cents).toBeNull();
 for(const patch of [{silent:true},{clipped:true},{clarity:.5},{clarity:NaN},{hz:NaN},{hz:0},{rmsDbfs:-70}])expect(tuning(sample(440,patch),true).cents).toBeNull();
});
