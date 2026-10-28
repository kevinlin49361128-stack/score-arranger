import { afterEach, describe, expect, it, vi } from "vitest";
import { AdaptiveFollower, type FollowState } from "./follower";
import { AccompanimentSession, type SessionAudio } from "./session";
import type { AccompanimentNote, CompiledAccompaniment } from "./score";
import { readRehearsals, saveRehearsal, type RehearsalRecord } from "./storage";

afterEach(() => vi.restoreAllMocks());

function note(id: string, quarter: number, duration = 1): AccompanimentNote {
  return { id, sourceId: id, occurrence: 1, measure: "1", quarter, duration, pitches: [69], velocity: 80 };
}
const score: CompiledAccompaniment = { title: "test", bpm: 120, duration: 4,
  solo: [note("s", 0, 4)], accompaniment: Array.from({ length: 4 }, (_, i) => note(String(i), i)), parts: [], warnings: [] };
class Audio implements SessionAudio {
  now = 0;
  scheduled: Array<{ id: string; on: number; off: number }> = [];
  active = new Set<string>();
  cleaned = 0;
  schedule(id: string, _pitches: number[], on: number, off: number) { this.scheduled.push({ id, on, off }); this.active.add(id); }
  cancel(id: string) { this.active.delete(id); }
  cancelAll() { this.cleaned++; this.active.clear(); }
}
function create(audio: Audio, override: Partial<ConstructorParameters<typeof AccompanimentSession>[1]> = {}) {
  return new AccompanimentSession(audio, { score, bpm: 120, startQuarter: 0, startTime: 1, adaptive: false, ...override });
}
describe("accompaniment session", () => {
  it("experimental recovery never reattacks an already started occurrence",()=>{
    const audio=new Audio();let state:FollowState={status:"tracking",quarter:0,bpm:120,confidence:1,reason:"test",anchorQuarter:0,anchorTime:1};
    const session=create(audio,{adaptive:true,reattackOnRecovery:true,shadowFollowerFactory:()=>({update:()=>state,tick:()=>state})});
    audio.now=.9;session.tick();audio.now=1.05;session.tick();state={...state,status:"recovering"};audio.now=1.1;session.tick();state={...state,status:"tracking",quarter:.4};audio.now=1.2;session.tick();
    expect(audio.scheduled).toHaveLength(1);expect(session.snapshot.played).toBe(1);expect(session.snapshot.late).toBe(0);
  });
  it("records starts between ticks before cancel/recovery (206 ms regression)",()=>{
    const audio=new Audio();let state:FollowState={status:"tracking",quarter:0,bpm:120,confidence:1,reason:"test",anchorQuarter:0,anchorTime:1};
    const session=create(audio,{adaptive:true,reattackOnRecovery:true,shadowFollowerFactory:()=>({update:()=>state,tick:()=>state})});
    audio.now=.9;session.tick();state={...state,status:"recovering"};audio.now=1.132;session.tick();
    state={...state,status:"tracking",quarter:.4};audio.now=1.206;session.tick();
    expect(audio.scheduled).toHaveLength(1);expect(session.snapshot.played).toBe(1);
    state={...state,quarter:1,anchorQuarter:1,anchorTime:1.5};audio.now=1.36;session.tick();
    expect(audio.scheduled).toHaveLength(2);expect(audio.scheduled[1].id).not.toBe(audio.scheduled[0].id); // real same-pitch rearticulation
  });
  it("allows recovery of a cancelled future event that never started",()=>{
    const audio=new Audio();let state:FollowState={status:"tracking",quarter:0,bpm:120,confidence:1,reason:"test",anchorQuarter:0,anchorTime:1};
    const session=create(audio,{adaptive:true,reattackOnRecovery:true,shadowFollowerFactory:()=>({update:()=>state,tick:()=>state})});
    audio.now=.9;session.tick();state={...state,status:"recovering"};audio.now=.95;session.tick();
    state={...state,status:"tracking",quarter:.2};audio.now=1.1;session.tick();
    expect(audio.scheduled).toHaveLength(2);expect(audio.scheduled[1].id).toBe(audio.scheduled[0].id);expect(audio.scheduled[1].on).toBeCloseTo(1.112);expect(session.snapshot.played).toBe(0);
  });
  it("distinct repeat occurrences and transport epochs may play the same pitch",()=>{
    const a=new Audio();const repeated={...score,accompaniment:[note('same@0',0),{...note('same@1',1),sourceId:'same@0',occurrence:2}]};
    const s=create(a,{score:repeated});for(let t=.9;t<2;t+=.01){a.now=t;s.tick();}s.stop();
    expect(a.scheduled).toHaveLength(2);expect(new Set(a.scheduled.map(x=>x.id)).size).toBe(2);
    const seek=create(a,{score:repeated,startTime:a.now+.3,startQuarter:1});for(let k=0;k<25;k++){a.now+=.01;seek.tick();}
    expect(a.scheduled).toHaveLength(3);expect(a.scheduled[2].id).not.toBe(a.scheduled[1].id);
  });
  it("does not resume scheduling on coast after recovery",()=>{
    const audio=new Audio();let state:FollowState={status:"recovering",quarter:0,bpm:120,confidence:0,reason:"test",anchorQuarter:0,anchorTime:1};
    const session=create(audio,{adaptive:true,shadowFollowerFactory:()=>({update:()=>state,tick:()=>state})});
    audio.now=.8;session.tick();state={...state,status:"coast"};audio.now=1.05;session.tick();expect(session.snapshot.status).toBe("coast");expect(audio.scheduled).toHaveLength(0);expect(session.snapshot.late).toBe(0);
    state={...state,status:"tracking",quarter:.2};audio.now=1.1;session.tick();expect(session.snapshot.status).toBe("tracking");expect(session.snapshot.late).toBe(0);
  });
  it("plans the q0 note before count-in ends with exact audio-clock starts", () => {
    const audio = new Audio(), session = create(audio);
    for (let i = 0; i <= 305; i++) { audio.now = i / 100; session.tick(); }
    expect(audio.scheduled.map(n => n.on)).toEqual([1, 1.5, 2, 2.5]);
    expect(session.snapshot.played).toBe(4);
    expect(session.snapshot.status).toBe("ended");
    expect(audio.active.size).toBe(0);
  });
  it("missed starts stop rather than play overdue notes", () => {
    const audio = new Audio(), session = create(audio); audio.now = 1.05; session.tick();
    expect(session.snapshot.reason).toBe("missed_attack"); expect(audio.scheduled).toHaveLength(0);
  });
  it("watchdog cleans committed sustained notes on a scheduling gap", () => {
    const audio = new Audio(), session = create(audio); audio.now = 0.9; session.tick();
    audio.now = 1.05; session.tick(); audio.now = 1.5; session.tick();
    expect(session.snapshot.reason).toBe("scheduler_gap"); expect(audio.active.size).toBe(0);
  });
  it("manual restart in a sustained note reattacks only its remaining length", () => {
    const audio = new Audio(), session = create(audio, { score: { ...score, accompaniment: [note("long", 0, 4)] }, startQuarter: 2 });
    audio.now = 0.9; session.tick();
    expect(audio.scheduled[0]).toMatchObject({ on: 1, off: 2 });
  });
  it("revises an uncommitted note-off when tempo changes without moving its onset", () => {
    const state: FollowState = { status: "countin", quarter: 0, bpm: 120, confidence: 1,
      reason: "countin", anchorQuarter: 0, anchorTime: 1 };
    vi.spyOn(AdaptiveFollower.prototype, "tick").mockImplementation(() => ({ ...state }));
    const audio = new Audio(), cancel = vi.spyOn(audio, "cancel"), session = create(audio, { adaptive: true });
    audio.now = 0.9; session.tick();
    expect(audio.scheduled[0]).toMatchObject({ on: 1, off: 1.5 });
    state.bpm = 90; audio.now = 0.91; session.tick();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(audio.scheduled[1]).toMatchObject({ on: 1, off: 1 + 60 / 90 });
    state.bpm = 60; audio.now = 0.98; session.tick();
    expect(audio.scheduled).toHaveLength(2); // The 40ms commit fence remains immutable.
  });
  it("stop is idempotent and a new session uses a new epoch", () => {
    const audio = new Audio(), first = create(audio); audio.now = .9; first.tick();
    first.stop(); first.stop(); expect(audio.cleaned).toBe(1);
    audio.now = 0; const second = create(audio); audio.now = .9; second.tick();
    expect(audio.scheduled[0].id).not.toBe(audio.scheduled[1].id);
    first.tick(); expect(audio.active.size).toBe(1);
  });
  it("missing audio ends adaptive accompaniment instead of coasting indefinitely", () => {
    const audio = new Audio(), session = create(audio, { adaptive: true });
    for (let i = 0; i < 200; i++) { audio.now = i / 100; session.tick(); }
    expect(session.snapshot.status).toBe("hold"); expect(audio.active.size).toBe(0);
  });
  it("rejects invalid starts before allocating sound", () => {
    expect(() => create(new Audio(), { startQuarter: 4 })).toThrow();
    expect(() => create(new Audio(), { bpm: Number.NaN })).toThrow();
  });
  it("stops at a fermata in either voice even in fixed tempo mode", () => {
    for (const part of ["solo", "accompaniment"] as const) {
      const audio = new Audio(), session = create(audio, { score: { ...score,
        [part]: [{ ...note("fermata", 0), fermata: true }, note("after", 1, 3)] } });
      for (let i = 0; i <= 160; i++) { audio.now = i / 100; session.tick(); }
      expect(session.snapshot.reason).toBe("fermata_manual_restart");
      expect(audio.active.size).toBe(0);
      expect(audio.scheduled.every(n => n.on < 1.5)).toBe(true);
    }
  });
});
describe("separate accompaniment history", () => {
  const record: RehearsalRecord = { id: "one", createdAt: "2026-10-23", title: "test", mode: "fixed", bpm: 120,
    startQuarter: 0, endQuarter: 4, frames: 0, played: 4, reason: "complete", emittedSound: false };
  it("survives reload and duplicate saves without touching another key", () => {
    const data = new Map([["score-arranger.tabs", "original"]]);
    const store = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
    saveRehearsal(store, record); saveRehearsal(store, record);
    expect(readRehearsals(store)).toEqual([record]); expect(data.get("score-arranger.tabs")).toBe("original");
    for (let i = 0; i < 30; i++) saveRehearsal(store, { ...record, id: String(i) });
    expect(readRehearsals(store)).toHaveLength(20);
  });
  it("ignores malformed history and surfaces write failure", () => {
    expect(readRehearsals({ getItem: () => "{" })).toEqual([]);
    expect(readRehearsals({ getItem: () => '[{"id":1}]' })).toEqual([]);
    expect(() => saveRehearsal({ getItem: () => null, setItem: () => { throw Error("quota"); } }, record)).toThrow("quota");
  });
});

it('silent recovery cancels all output, omits elapsed attacks, then schedules only future events',()=>{
 const state:FollowState={status:'tracking',quarter:0,bpm:120,confidence:.9,reason:'confirmed_attack',anchorQuarter:0,anchorTime:1};
 vi.spyOn(AdaptiveFollower.prototype,'tick').mockImplementation(()=>({...state}));
 const audio=new Audio(),session=create(audio,{adaptive:true,silentRecovery:true});
 audio.now=.9;session.tick();expect(audio.scheduled).toHaveLength(1);
 state.status='recovering';state.quarter=.1;
 for(let t=1;t<2.2;t+=.02){audio.now=t;session.tick();expect(audio.active.size).toBe(0);}
 expect(audio.scheduled).toHaveLength(1);
 state.status='tracking';state.quarter=2.4;state.anchorQuarter=2;state.anchorTime=2;
 for(let t=2.2;t<2.5;t+=.02){audio.now=t;session.tick();}
 expect(audio.scheduled).toHaveLength(2);expect(audio.scheduled[1].on).toBe(2.5);
 expect(session.snapshot.status).not.toBe('hold');
});

it('optional audible count-in uses the audio clock without counting clicks as score notes',()=>{
 const audio=new Audio(),session=create(audio,{startTime:2,countInBeats:2});
 for(let t=0;t<2.1;t+=.01){audio.now=t;session.tick();}
 const clicks=audio.scheduled.filter(n=>n.id.startsWith('countin:'));
 expect(clicks.map(n=>n.on)).toEqual([1,1.5]);expect(session.snapshot.played).toBe(1);
});

describe('experimental evidence-gated starts',()=>{
 it('does not predict an unconfirmed next attack; joins its supported remainder after a pause',()=>{
  const audio=new Audio();let state:FollowState={status:'countin',quarter:0,bpm:120,confidence:0,reason:'test',anchorQuarter:0,anchorTime:1};
  let window:{start:number;end:number}|null=null;
  const session=create(audio,{adaptive:true,evidenceGatedStarts:true,reattackOnRecovery:true,shadowFollowerFactory:()=>({update:()=>state,tick:()=>state,confirmedWindow:()=>window})});
  audio.now=.9;session.tick();expect(audio.scheduled).toHaveLength(0);
  state={...state,status:'tracking',quarter:.2,confidence:1};window={start:0,end:1};audio.now=1.1;session.tick();expect(audio.scheduled[0].on).toBeCloseTo(1.112);
  for(let t=1.2;t<1.5;t+=.1){audio.now=t;session.tick();}expect(audio.scheduled).toHaveLength(1);
  state={...state,status:'recovering'};window=null;
  for(let t=1.5;t<3.5;t+=.1){audio.now=t;session.tick();}expect(audio.scheduled).toHaveLength(1);
  state={...state,status:'tracking',quarter:1.2,anchorQuarter:1,anchorTime:3.5};window={start:1,end:2};audio.now=3.6;session.tick();
  expect(audio.scheduled).toHaveLength(2);expect(audio.scheduled[1].on).toBeCloseTo(3.612);expect(session.snapshot.status).toBe('tracking');
 });
 it('omits an expired event rather than catching up stale sound or disabling the safety fence',()=>{
  const audio=new Audio();const state:FollowState={status:'tracking',quarter:.99,bpm:240,confidence:1,reason:'test',anchorQuarter:0,anchorTime:1};
  const session=create(audio,{adaptive:true,evidenceGatedStarts:true,shadowFollowerFactory:()=>({update:()=>state,tick:()=>state,confirmedWindow:()=>({start:0,end:1})})});
  audio.now=1.24;session.tick();expect(audio.scheduled).toHaveLength(0);expect(session.snapshot.status).toBe('tracking');
 });
 it('requires driver evidence and leaves legacy missed-attack safety intact',()=>{
  expect(()=>create(new Audio(),{evidenceGatedStarts:true})).toThrow();
  const a=new Audio(),s=create(a);a.now=1.1;s.tick();expect(s.snapshot.reason).toBe('missed_attack');
 });
});

it('gated starts preserve repeated same-pitch occurrences while cancelling unstarted uncertain output',()=>{
 const audio=new Audio();let state:FollowState={status:'tracking',quarter:.2,bpm:120,confidence:1,reason:'test',anchorQuarter:0,anchorTime:1};
 let interval:{start:number;end:number}|null={start:0,end:1};
 const s=create(audio,{adaptive:true,evidenceGatedStarts:true,shadowFollowerFactory:()=>({update:()=>state,tick:()=>state,confirmedWindow:()=>interval})});
 audio.now=1.1;s.tick();expect(audio.scheduled).toHaveLength(1);
 state={...state,status:'coast'};interval=null;audio.now=1.105;s.tick();expect(audio.active.size).toBe(0);
 state={...state,status:'tracking'};interval={start:0,end:1};audio.now=1.12;s.tick();
 for(let t=1.14;t<1.6;t+=.02){audio.now=t;s.tick();}
 state={...state,quarter:1.2,anchorQuarter:1,anchorTime:1.5};interval={start:1,end:2};audio.now=1.6;s.tick();
 expect(audio.scheduled.at(-1)!.id).not.toBe(audio.scheduled[0].id);expect(audio.active.size).toBeGreaterThan(0);
});

it('predicts subdivisions inside a confirmed sustained interval without requiring one trigger per accompaniment note',()=>{
 const a=new Audio();const state:FollowState={status:'tracking',quarter:.2,bpm:120,confidence:1,reason:'test',anchorQuarter:0,anchorTime:1};
 let updates=0;
 const s=create(a,{adaptive:true,evidenceGatedStarts:true,shadowFollowerFactory:()=>({update:()=>{updates++;return state;},tick:()=>state,confirmedWindow:()=>({start:0,end:4})})});
 for(let t=1.1;t<2.7;t+=.01){a.now=t;s.tick();}
 expect(updates).toBe(0);expect(a.scheduled.map(n=>n.on)).toEqual([1.112,1.5,2,2.5]);
 expect(new Set(a.scheduled.map(n=>n.id)).size).toBe(4);
});

it('passes scaled fp sustain and suppresses the strong attack on a mid-note seek',()=>{for(const startQuarter of [0,1]){const audio=new Audio(),spy=vi.spyOn(audio,'schedule');const fpScore={...score,accompaniment:[{...note('fp',0,4),velocity:96,sustainVelocity:54}]};const session=create(audio,{score:fpScore,startQuarter,accompanimentLevel:.5});audio.now=.9;session.tick();expect(spy).toHaveBeenCalled();const args=spy.mock.calls[0] as unknown[];expect(args.slice(4)).toEqual(startQuarter===0?[48,27]:[27,undefined]);session.stop();}});
