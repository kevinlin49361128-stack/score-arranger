import { Midi } from "@tonejs/midi";
import { beforeEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({
  state: "started", seconds: 5, getSecondsAtTime: vi.fn((time: number) => time - 100),
}));
const audio = vi.hoisted(() => ({ now: 104.9, raw: {} as { outputLatency?: number; baseLatency?: number } }));
vi.mock("tone", () => ({
  Transport: transport,
  immediate: () => audio.now,
  getContext: () => ({ rawContext: audio.raw }),
}));
import {
  heardTransportSeconds, midiOnsets, quarterAtSourceSeconds, transportSecondsAtQuarter,
} from "./heardPosition";

function song(): Midi {
  const midi = new Midi();
  midi.header.setTempo(120);
  midi.header.tempos.push({ ticks: midi.header.ppq * 8, bpm: 60 });
  midi.header.update();
  const track = midi.addTrack();
  track.addNote({ midi: 60, ticks: 0, durationTicks: 10 });
  track.addNote({ midi: 62, ticks: midi.header.ppq * 1.5, durationTicks: 10 });
  return midi;
}

describe("heardPosition", () => {
  beforeEach(() => { transport.state = "started"; audio.raw = {}; });

  it("播放中取聽到的時間, 不含 lookAhead, 並扣掉輸出延遲", () => {
    expect(heardTransportSeconds()).toBeCloseTo(4.9);
    audio.raw = { outputLatency: 0.05 };
    expect(heardTransportSeconds()).toBeCloseTo(4.85);
  });

  it("暫停時就是 Transport 的位置", () => {
    transport.state = "paused";
    expect(heardTransportSeconds()).toBe(5);
  });

  it("位置 ↔ 秒數可互換, 跨過變速、慢速練習、預備拍與選段加速", () => {
    const midi = song();
    const conversions = [
      (s: number) => s, // 原速
      (s: number) => (s - 2) / (1 / 0.75), // 預備拍 2 秒 + 75% 速度
      (s: number) => 3 + s / 1.6, // 選段加速: 從第 3 秒起
    ];
    for (const sourceSeconds of conversions) {
      for (const quarter of [6.5, 8, 11.25]) {
        const seconds = transportSecondsAtQuarter(midi, quarter, sourceSeconds);
        expect(quarterAtSourceSeconds(midi, sourceSeconds(seconds))).toBeCloseTo(quarter, 2);
      }
    }
  });

  it("預備拍期間停在開頭", () => {
    expect(quarterAtSourceSeconds(song(), -1.5)).toBe(0);
  });

  it("起音點以四分音符為單位", () => {
    expect(midiOnsets(song())).toEqual([0, 1.5]);
  });
});
