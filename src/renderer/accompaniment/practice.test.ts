import { describe, expect, it } from "vitest";
import { DEFAULT_PRACTICE, PresetClock, validatePractice } from "./practice";
import { AccompanimentSession, type SessionAudio } from "./session";
import type { CompiledAccompaniment } from "./score";

describe("preset practice timing", () => {
  it("integrates a linear ritardando and inverts score position", () => {
    const clock = new PresetClock(16,120,[{quarter:0,bpm:120,ramp:true,pause:0},{quarter:8,bpm:60,ramp:false,pause:0}]);
    expect(clock.at(8)).toBeCloseTo(8*Math.log(2));
    expect(clock.at(16)).toBeCloseTo(8*Math.log(2)+8);
    for (let q=0;q<16;q+=.125) expect(clock.quarter(clock.at(q))).toBeCloseTo(q,8);
  });
  it("keeps pause arrival and departure separate and holds the displayed position", () => {
    const clock = new PresetClock(8,120,[{quarter:4,bpm:120,ramp:false,pause:2}]);
    expect(clock.at(4,false)).toBe(2); expect(clock.at(4)).toBe(4);
    expect(clock.quarter(3)).toBeCloseTo(4); expect(clock.at(8)).toBe(6);
  });
  it("rejects invalid settings, duplicate points and unbounded pauses", () => {
    expect(()=>validatePractice({...DEFAULT_PRACTICE,end:4},0,4)).not.toThrow();
    for(const rounds of [0,1.5,21,NaN]) expect(()=>validatePractice({...DEFAULT_PRACTICE,end:4,rounds},0,4)).toThrow();
    for(const points of [[{quarter:0,bpm:0,ramp:false,pause:0}],[{quarter:0,bpm:120,ramp:false,pause:31}],Array(2).fill({quarter:0,bpm:120,ramp:false,pause:0})]) expect(()=>new PresetClock(8,120,points)).toThrow();
  });
  it("schedules both roles with independent volume and stops at selected boundary", () => {
    const n=(id:string,quarter:number)=>({id,sourceId:id,occurrence:0,measure:'1',quarter,duration:1,pitches:[69],velocity:80});
    const score:CompiledAccompaniment={title:'test',bpm:120,duration:4,solo:[n('s',0)],accompaniment:[n('a',0),n('b',2)],parts:[],warnings:[]};
    const events:Array<{id:string;on:number;off:number;velocity:number}>=[];
    const audio:SessionAudio={now:0,schedule(id,_p,on,off,velocity){events.push({id,on,off,velocity});},cancel(){},cancelAll(){}};
    const session=new AccompanimentSession(audio,{score,bpm:120,startQuarter:0,startTime:1,adaptive:false,endQuarter:2,soloLevel:.5,accompanimentLevel:.25,tempo:[{quarter:1,bpm:60,ramp:false,pause:1}]});
    for(let i=0;i<401;i++){Object.assign(audio,{now:i/100});session.tick();}
    expect(events.map(e=>e.velocity)).toEqual([20,40]);
    expect(events.map(e=>[e.on,e.off])).toEqual([[1,1.5],[1,1.5]]);
    expect(session.snapshot.reason).toBe('complete');
  });
});
