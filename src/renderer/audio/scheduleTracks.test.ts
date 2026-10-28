import { describe, expect, it, vi } from "vitest";

const scheduled: { time: number; cb: (t: number) => void }[] = [];
vi.mock("tone", () => ({
  Transport: {
    schedule: (cb: (t: number) => void, time: number) => {
      scheduled.push({ time, cb });
      return scheduled.length;
    },
  },
  Frequency: (name: string) => ({ toFrequency: () => (name === "A4" ? 440 : 261.63) }),
}));

import { scheduleTracks, type ScheduleTracksOptions } from "./scheduleTracks";

function setup(overrides: Partial<ScheduleTracksOptions> = {}) {
  scheduled.length = 0;
  const played: { pitch: unknown; dur: number; vel: number }[] = [];
  const instrument = {
    triggerAttackRelease: (pitch: unknown, dur: number, _t: number, vel: number) => {
      played.push({ pitch, dur, vel });
    },
  };
  const midi = {
    tracks: [
      { name: "Piano", notes: [
        { name: "A4", midi: 69, time: 0, duration: 1, velocity: 0.5 },
        { name: "C4", midi: 60, time: 2, duration: 1, velocity: 0.8 },
      ] },
      { name: "Muted", notes: [{ name: "E4", midi: 64, time: 0, duration: 4, velocity: 1 }] },
    ],
  };
  const ids = { current: [] as number[] };
  const options = {
    midi,
    router: { routeTrack: () => "piano", get: () => instrument },
    stretch: 1,
    countInOffset: 0,
    tuningHz: 440,
    humanize: false,
    physicalStrings: false,
    trackPlayable: (i: number) => i === 0,
    velGain: () => 1,
    vscoBankRef: { current: {} },
    violinFilterRef: { current: null },
    celloFilterRef: { current: null },
    scheduledIdsRef: ids,
    ...overrides,
  } as unknown as ScheduleTracksOptions;
  return { options, played, ids };
}

describe("scheduleTracks", () => {
  it("只排程可發聲 track, 回傳最後一音結束時間", () => {
    const { options, ids } = setup();
    expect(scheduleTracks(options)).toBe(3);
    expect(scheduled.map((s) => s.time)).toEqual([0, 2]);
    expect(ids.current).toHaveLength(2);
  });

  it("慢速 stretch 與 count-in 位移同時作用於起音與時值", () => {
    const { options, played } = setup({ stretch: 2, countInOffset: 1.5 });
    expect(scheduleTracks(options)).toBe(1.5 + 2 * 3);
    expect(scheduled.map((s) => s.time)).toEqual([1.5, 5.5]);
    scheduled[0].cb(0);
    expect(played[0].dur).toBe(2);
  });

  it("非 440 的調音基準轉為頻率偏移, 440 時保持音名", () => {
    const base = setup();
    scheduleTracks(base.options);
    scheduled[0].cb(0);
    expect(base.played[0].pitch).toBe("A4");

    const baroque = setup({ tuningHz: 415 });
    scheduleTracks(baroque.options);
    scheduled[0].cb(0);
    expect(baroque.played[0].pitch as number).toBeCloseTo(415, 5);
    const orchestra=setup({tuningHz:442}); scheduleTracks(orchestra.options); scheduled[0].cb(0); expect(orchestra.played[0].pitch).toBeCloseTo(442,5);
  });

  it("velocity 乘上聲部增益並以 1 為上限", () => {
    const { options, played } = setup({ velGain: () => 3 });
    scheduleTracks(options);
    scheduled[1].cb(0);
    expect(played[0].vel).toBe(1);
  });
});
