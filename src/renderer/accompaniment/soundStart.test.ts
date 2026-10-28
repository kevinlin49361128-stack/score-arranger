import { AccompanimentSession } from "./session";
import { describe, expect, it, vi } from "vitest";
import { SoundStartGate, soundStartJoin, soundStartTarget, waitForSoundStart, type StartCapture } from "./soundStart";
import type { AudioFrame } from "./audio";
import type { CompiledAccompaniment } from "./score";

function frames(frequency: number, quiet=.4, duration=1, sampleRate=48000, noisy=false): AudioFrame[] {
  const size=2048, hop=Math.round(sampleRate/50), result:AudioFrame[]=[];
  let seed=42;
  for(let first=0;first+size<duration*sampleRate;first+=hop){
    const samples=Float32Array.from({length:size},(_,i)=>{
      const t=(first+i)/sampleRate;
      if(t<quiet)return 0;
      if(noisy){seed=(1664525*seed+1013904223)>>>0;return (seed/2**32-.5)*.2;}
      return .15*Math.sin(2*Math.PI*frequency*t);
    });
    result.push({samples,sampleRate,sequence:result.length,firstSample:first,availableTime:(first+size)/sampleRate,centerTime:(first+size/2)/sampleRate,rms:Math.sqrt(samples.reduce((a,v)=>a+v*v,0)/size),onset:false});
  }
  return result;
}
function run(fs:AudioFrame[],pitch=69,tuning=440){const gate=new SoundStartGate(pitch,tuning);return fs.flatMap(f=>{const e=gate.feed(f);return e?[e]:[];});}
const score={duration:16,solo:[{quarter:0,duration:2,pitches:[69]}]} as CompiledAccompaniment;

describe("opt-in sound start",()=>{
  it.each([415,440,442])("uses exact A4 %s and triggers once from causal PCM",a4=>{
    const found=run(frames(a4),69,a4);expect(found).toHaveLength(1);
    console.info(JSON.stringify({a4,onset:.4,estimatedOnset:found[0].onsetTime,confirmed:found[0].confirmedTime,join:soundStartJoin(0,found[0].onsetTime,found[0].confirmedTime,120,4).startTime}));
    expect(found[0].confirmedTime-.4).toBeGreaterThanOrEqual(.1);
    expect(found[0].confirmedTime-.4).toBeLessThan(.22);
    expect(Math.abs(found[0].onsetTime-.4)).toBeLessThan(.03);
  });
  it.each([55,76,88])("matches other octaves without octave folding: %s",pitch=>{
    expect(run(frames(442*2**((pitch-69)/12)),pitch,442)).toHaveLength(1);
  });
  it("rejects wrong notes, octave errors, noise and a background tone already present",()=>{
    for(const f of [392,880,220])expect(run(frames(f))).toHaveLength(0);
    expect(run(frames(440,.4,1,48000,true))).toHaveLength(0);
    expect(run(frames(440,0))).toHaveLength(0);
  });
  it("rejects a short attack, and does not turn a wrong note into a trigger without new silence",()=>{
    const fs=frames(440);const short=fs.map(f=>f.centerTime>.46?{...f,samples:new Float32Array(2048),rms:0}:f);
    expect(run(short)).toHaveLength(0);
    const wrong=frames(392),good=frames(440);expect(run(wrong.map((f,i)=>f.centerTime>.7?good[i]:f))).toHaveLength(0);
  });
  it("requires fresh silence after discontinuity and rejects invalid PCM",()=>{
    const gate=new SoundStartGate(69,440),f=frames(440)[0];
    gate.feed(f);expect(()=>gate.feed({...f,sequence:2,availableTime:.1})).toThrow(/缺段/);
    expect(()=>new SoundStartGate(69,440).feed({...f,samples:Float32Array.of(Number.NaN)})).toThrow();
  });
  it.each([44100,96000])("supports capture sample rate %s",rate=>{
    expect(run(frames(440,.4,1,rate))).toHaveLength(1);
  });
  it("does not arm microphone for an already aborted request",async()=>{
    const audio={now:0,startMic:vi.fn(),stopInput:vi.fn()},abort=new AbortController();abort.abort();
    await expect(waitForSoundStart(audio,new SoundStartGate(69,440),abort.signal,()=>{})).rejects.toThrow(/取消/);
    expect(audio.startMic).not.toHaveBeenCalled();
  });
  it("rejects permission failure and late frames with cleanup",async()=>{
    const stopInput=vi.fn();
    await expect(waitForSoundStart({now:0,stopInput,startMic:async()=>{throw Error("收音權限拒絕");}},new SoundStartGate(69,440),new AbortController().signal,()=>{})).rejects.toThrow(/權限/);
    await expect(waitForSoundStart({now:9,stopInput,startMic:async feed=>feed(frames(440)[0])},new SoundStartGate(69,440),new AbortController().signal,()=>{})).rejects.toThrow(/延遲/);
    expect(stopInput).toHaveBeenCalledTimes(2);
  });
  it("PCM trigger drives real fixed session scheduler once without countdown or replaying elapsed notes",()=>{
    const found=run(frames(440))[0];
    const note=(id:string,q:number,duration:number)=>({id,sourceId:id,occurrence:0,measure:"1",quarter:q,duration,pitches:[69],velocity:80});
    const compiled:CompiledAccompaniment={...score,title:"trigger",bpm:120,parts:[],warnings:[],solo:[note("solo",0,4)],accompaniment:[note("short",0,.1),note("long",0,2),note("next",2,2)]};
    const scheduled:Array<{id:string;on:number;off:number}>=[];
    const audio={now:found.confirmedTime,schedule:(id:string,_p:number[],on:number,off:number)=>scheduled.push({id,on,off}),cancel:()=>{},cancelAll:()=>{}};
    const join=soundStartJoin(0,found.onsetTime,audio.now,120,4);
    const session=new AccompanimentSession(audio,{score:compiled,bpm:120,...join,adaptive:false,endQuarter:4,countInBeats:0});
    for(let i=0;i<200;i++){session.tick();audio.now+=.01;}
    expect(scheduled).toHaveLength(2);expect(scheduled.some(e=>e.id.includes("short")||e.id.includes("countin"))).toBe(false);
    expect(scheduled[0].on).toBeCloseTo(join.startTime);
    expect(scheduled[1].on).toBeCloseTo(found.onsetTime+1);
    expect(scheduled[0].off).toBeCloseTo(found.onsetTime+1);
    session.stop();const count=scheduled.length;audio.now+=1;session.tick();expect(scheduled).toHaveLength(count);
  });
  it("checks exact monophonic attack, duration and rest",()=>{
    expect(soundStartTarget(score,0,100).pitch).toBe(69);
    expect(soundStartTarget(score,.5,100).reason).toMatch(/中途/);
    expect(soundStartTarget(score,3,100).reason).toMatch(/休止/);
    expect(soundStartTarget({...score,solo:[{...score.solo[0],pitches:[69,76]}]},0,100).reason).toMatch(/多音/);
    expect(soundStartTarget({...score,solo:[{...score.solo[0],duration:.25}]},0,100).reason).toMatch(/太短/);
  });
  it("joins elapsed score time rather than replaying the first beat/counting in",()=>{
    const joined=soundStartJoin(4,10,10.14,120,6);
    expect(joined.startTime).toBeCloseTo(10.26);
    expect(joined.startQuarter).toBeCloseTo(4.52);
    expect(()=>soundStartJoin(4,10,11,120,6)).toThrow();
  });
  it("closes input once on success and ignores repeated callbacks",async()=>{
    let feed!:(f:AudioFrame)=>void;
    const audio={now:0,startMic:vi.fn(async(f:(v:AudioFrame)=>void)=>{feed=f;}),stopInput:vi.fn()};
    const done=waitForSoundStart(audio,new SoundStartGate(69,440),new AbortController().signal,()=>{});
    for(const f of frames(440)){audio.now=f.availableTime;feed(f);}
    await expect(done).resolves.toHaveProperty("onsetTime");expect(audio.stopInput).toHaveBeenCalledTimes(1);
  });
  it("cancels pending permissions, discards stale frames, and permits a fresh retry",async()=>{
    let feed!:(f:AudioFrame)=>void;
    const audio:StartCapture={now:0,startMic:f=>{feed=f;return new Promise(()=>{});},stopInput:vi.fn()};
    const abort=new AbortController(), status=vi.fn();
    const done=waitForSoundStart(audio,new SoundStartGate(69,440),abort.signal,status);
    abort.abort();await expect(done).rejects.toThrow(/取消/);
    frames(440).forEach(feed);expect(status).not.toHaveBeenCalled();expect(audio.stopInput).toHaveBeenCalledOnce();
    const next=waitForSoundStart({...audio,startMic:async()=>{throw Error("裝置不存在");}},new SoundStartGate(69,440),new AbortController().signal,status);
    await expect(next).rejects.toThrow(/裝置/);
  });
  it("times out even when permission request never resolves",async()=>{
    vi.useFakeTimers();
    const audio={now:0,startMic:()=>new Promise<void>(()=>{}),stopInput:vi.fn()};
    const done=waitForSoundStart(audio,new SoundStartGate(69,440),new AbortController().signal,()=>{});
    const assertion=expect(done).rejects.toThrow(/30 秒/);
    await vi.advanceTimersByTimeAsync(30000);await assertion;expect(audio.stopInput).toHaveBeenCalledOnce();vi.useRealTimers();
  });
});
