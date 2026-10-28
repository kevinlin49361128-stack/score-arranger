import { describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({
  position: 0 as number | string,
  pause: vi.fn(),
  cancel: vi.fn(),
  start: vi.fn(),
  scheduled: [] as { time: number; cb: (t: number) => void }[],
  once: [] as { time: number; cb: () => void }[],
  schedule(cb: (t: number) => void, time: number) {
    this.scheduled.push({ time, cb });
    return this.scheduled.length;
  },
  scheduleOnce(cb: () => void, time: number) {
    this.once.push({ time, cb });
    return 100 + this.once.length;
  },
}));
vi.mock("tone", () => ({ Transport: transport }));
vi.mock("../utils/metronomeSounds", () => ({
  MetronomeVoice: class {
    fire = vi.fn();
  },
}));

vi.stubGlobal("window", globalThis);
import { startAccelLoop, type AccelLoopOptions } from "./accelLoop";

function setup(bpm = 100, accelMax = 120, step = 10) {
  transport.scheduled.length = 0;
  transport.once.length = 0;
  const played: number[] = [];
  const instrument = { triggerAttackRelease: (_n: string, d: number) => played.push(d) };
  const midi = {
    tracks: [{ name: "V", notes: [
      { name: "C4", time: 0, duration: 1, velocity: 0.5 }, // 小節 1
      { name: "D4", time: 2, duration: 1, velocity: 0.5 }, // 小節 2
      { name: "E4", time: 4, duration: 1, velocity: 0.5 }, // 小節 3 (區段外)
    ] }],
  };
  const refs = {
    sourceSecondsRef: { current: (s:number)=>s },
    measureNumberOffsetRef: { current: 0 },
    measureStartsRef: { current: [] as number[] },
    metronomeEnabledRef: { current: false },
    metronomeVoiceRef: { current: null },
    scheduledIdsRef: { current: [] as number[] },
    totalDurationRef: { current: 0 },
    accelActiveRef: { current: false },
    drillRunRef: { current: { passes: 0, bpmReached: 0 } },
  };
  const options = {
    midi, router: { routeTrack: () => "p", get: () => instrument },
    unstretched: [0, 2, 4], loopStart: 1, loopEnd: 2, bpm,
    playbackRate: 1, loopAccelStep: step, loopAccelMax: accelMax,
    beatGrid: [], metroSoundId: "woodblock",
    trackPlayable: () => true, velGain: () => 1,
    ...refs,
  } as unknown as AccelLoopOptions;
  return { options, refs, played };
}

describe("startAccelLoop", () => {
  it("第一圈只排選段內音符, 並記錄小節偏移與總長", () => {
    const { options, refs } = setup();
    startAccelLoop(options);
    expect(refs.accelActiveRef.current).toBe(true);
    expect(refs.measureNumberOffsetRef.current).toBe(0);
    expect(refs.measureStartsRef.current).toEqual([0, 2]);
    expect(transport.scheduled.map((s) => s.time)).toEqual([0, 2]);
    expect(refs.totalDurationRef.current).toBe(3);
    expect(transport.start).toHaveBeenCalledWith("+0.05");
  });

  it("圈末處理器累計圈數與已達速度, 並加速到上限為止", () => {
    const { options, refs } = setup(100, 110, 10);
    vi.useFakeTimers();
    startAccelLoop(options);
    transport.once[0].cb();
    expect(refs.drillRunRef.current).toEqual({ passes: 1, bpmReached: 100 });
    vi.runAllTimers();
    // 第二圈 bpm=110: st = 100/110, 第 2 個音起點縮短
    const second = transport.scheduled.slice(-2).map((s) => s.time);
    expect(second[1]).toBeCloseTo(2 * 100 / 110, 5);
    expect(refs.sourceSecondsRef.current(second[1])).toBeCloseTo(2,8);
    vi.useRealTimers();
  });

  it("選段慢速游標換回來源秒，包含起始偏移",()=>{
    const {options,refs}=setup();options.loopStart=2;options.loopEnd=3;options.playbackRate=.5;
    startAccelLoop(options);
    expect(refs.sourceSecondsRef.current(0)).toBe(2);
    expect(refs.sourceSecondsRef.current(2)).toBe(3);
  });

  it("accelActiveRef 關閉後不再續圈", () => {
    const { options, refs } = setup();
    startAccelLoop(options);
    refs.accelActiveRef.current = false;
    const before = transport.scheduled.length;
    transport.once[0].cb();
    expect(transport.scheduled.length).toBe(before);
  });
});
