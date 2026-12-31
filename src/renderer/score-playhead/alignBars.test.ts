import { describe, expect, it } from "vitest";
import { alignBars, type NotatedBar } from "./alignBars";

const full = (struck: number[], length = 4): NotatedBar => ({ length, struck, possibleLengths: [] });
/** 把各小節的起音點排成 MIDI 時間 */
const play = (bars: Array<{ struck: number[]; lasts: number }>) => {
  let start = 0;
  return bars.flatMap(({ struck, lasts }) => {
    const onsets = struck.map((at) => start + at);
    start += lasts;
    return onsets;
  });
};

describe("alignBars — 譜面小節 vs 播放 MIDI 的實際長度", () => {
  it("一致時維持譜面長度, 包括以休止符結尾的小節", () => {
    const bars = [full([0, 1, 2, 3]), { length: 4, struck: [0], possibleLengths: [1, 2, 3] }, full([0, 2])];
    expect(alignBars(bars, play([{ struck: [0, 1, 2, 3], lasts: 4 }, { struck: [0], lasts: 4 }, { struck: [0, 2], lasts: 4 }]))).toEqual([4, 4, 4]);
  });

  it("弱起被補滿整小節 → 還原成實際長度", () => {
    const bars = [{ length: 4, struck: [0], possibleLengths: [1] }, full([0, 1, 2, 3]), full([0, 1.5, 2])];
    expect(alignBars(bars, play([{ struck: [0], lasts: 1 }, { struck: [0, 1, 2, 3], lasts: 4 }, { struck: [0, 1.5, 2], lasts: 4 }]))).toEqual([1, 4, 4]);
  });

  it("曲中被反覆記號切開的兩個半小節 (Haydn op.1 no.1 的情況)", () => {
    const bars = [
      full([0, 0.5, 1, 1.5], 3),
      { length: 3, struck: [0, 1, 2], possibleLengths: [2.5] },
      { length: 3, struck: [0], possibleLengths: [0.5, 2.5] },
      full([0, 1, 1.5, 2], 3),
    ];
    const lasts = [3, 2.5, 0.5, 3];
    expect(alignBars(bars, play(bars.map((b, i) => ({ struck: [...b.struck], lasts: lasts[i]! }))))).toEqual(lasts);
  });

  it("結尾的長音與休止不會被縮短", () => {
    const bars = [full([0, 1, 2]), { length: 4, struck: [0], possibleLengths: [2] }, { length: 4, struck: [0], possibleLengths: [2] }];
    expect(alignBars(bars, [0, 1, 2, 4, 8])).toEqual([4, 4, 4]);
  });

  it("空譜與沒有音符的 MIDI 不會出錯", () => {
    expect(alignBars([], [1, 2])).toEqual([]);
    expect(alignBars([full([0]), full([])], [])).toEqual([4, 4]);
  });
});
