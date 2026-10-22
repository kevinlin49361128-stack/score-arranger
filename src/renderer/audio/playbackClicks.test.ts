import { describe, expect, it, vi } from "vitest";

const scheduled: { time: number; cb: (t: number) => void }[] = [];
vi.mock("tone", () => ({
  Transport: {
    schedule: (cb: (t: number) => void, time: number) => {
      scheduled.push({ time, cb });
      return scheduled.length;
    },
  },
}));
vi.mock("../utils/metronomeSounds", () => ({
  MetronomeVoice: class {
    fire = vi.fn();
    dispose = vi.fn();
  },
}));

import { bakeVoiceEnvelope, scheduleMetronomeClicks } from "./playbackClicks";

function clickOptions(overrides = {}) {
  scheduled.length = 0;
  return {
    metroSoundId: "woodblock" as const,
    metronomeEnabled: false,
    voiceRef: { current: null as unknown as { fire: ReturnType<typeof vi.fn> } | null },
    scheduledIdsRef: { current: [] as number[] },
    countInBeats: 4,
    countInOffset: 2,
    firstNumer: 4,
    beatSec: 0.5,
    beatGrid: [
      { time: 0, accent: true },
      { time: 0.5, accent: false },
    ],
    stretch: 1,
    ...overrides,
  };
}

describe("scheduleMetronomeClicks", () => {
  it("沒有 count-in 且節拍器關閉時不排任何點擊", () => {
    const o = clickOptions({ countInBeats: 0, countInOffset: 0 });
    scheduleMetronomeClicks(o as never);
    expect(scheduled).toHaveLength(0);
    expect(o.voiceRef.current).toBeNull();
  });

  it("count-in 在音樂前每拍一聲, 每小節第 1 拍為重音", () => {
    const o = clickOptions();
    scheduleMetronomeClicks(o as never);
    expect(scheduled.map((s) => s.time)).toEqual([0, 0.5, 1, 1.5]);
    for (const s of scheduled) s.cb(0);
    const calls = o.voiceRef.current!.fire.mock.calls.map((c) => c[1]);
    expect(calls).toEqual(["accent", "normal", "normal", "normal"]);
  });

  it("節拍器開啟時另依 beatGrid 逐拍, 時間含縮放與 count-in 位移", () => {
    const o = clickOptions({ metronomeEnabled: true, countInBeats: 0, countInOffset: 1, stretch: 2 });
    scheduleMetronomeClicks(o as never);
    expect(scheduled.map((s) => s.time)).toEqual([1, 2]);
    expect(o.scheduledIdsRef.current).toHaveLength(2);
  });
});

describe("bakeVoiceEnvelope", () => {
  it("把每個 track 的音符 velocity 烤進 0.04s 格子, 含縮放與位移", () => {
    const midi = {
      tracks: [{ notes: [{ time: 0, duration: 0.2, velocity: 0.7 }] }, { notes: [] }],
    };
    const { step, env } = bakeVoiceEnvelope(midi as never, 2, 0.4, 1);
    expect(step).toBe(0.04);
    const a = env.get(0)!;
    expect(a[Math.floor(0.4 / step)]).toBeCloseTo(0.7);
    expect(a[0]).toBe(0);
    expect(Math.max(...env.get(1)!)).toBe(0);
  });
});
