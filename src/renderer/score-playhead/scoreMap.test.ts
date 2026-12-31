import { describe, expect, it } from "vitest";
import { type MeasureGeometry, ScoreMap } from "./scoreMap";

/** 每小節寬 100 px、長 4 拍, 四個四分音符從左緣 10 px 起、間隔 20 px */
const bar = (i: number): MeasureGeometry => ({ length: 4, xStart: i * 100 + 5, xEnd: i * 100 + 100, onsets: [0, 1, 2, 3].map(k => ({ at: k, x: i * 100 + 10 + k * 20 })) });
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

describe("ScoreMap", () => {
  it('straight through: at each onset the line is on the note, and it is linear in between', () => {
    const m = new ScoreMap({ measures: [bar(0), bar(1)] });
    near(m.xAt(0), 10); near(m.xAt(1), 30); near(m.xAt(1.5), 40);
    near(m.xAt(3.5), 90); near(m.xAt(4), 110);
    near(m.xAt(8), 200); near(m.xAt(99), 200); near(m.xAt(-1), 10); near(m.xAt(NaN), 10);
  });

  it('repeat with endings: runs to the barline, then jumps', () => {
    const m = new ScoreMap({ measures: [bar(0), bar(1), bar(2)], order: [0, 1, 0, 2] });
    expect(m.length).toBe(16);
    expect(m.xAt(8 - 1e-4) > 199.9).toBe(true);
    near(m.xAt(8), 10);
    expect(m.xAt(12 - 1e-4) > 99.9).toBe(true);
    near(m.xAt(12), 210);
    expect(m.measureAt(9)).toEqual({ index: 0, step: 2, pass: 2, offset: 1 });
    expect(m.measureAt(1)).toEqual({ index: 0, step: 0, pass: 1, offset: 1 });
  });

  it('unrolled distance is invertible and never decreases', () => {
    const m = new ScoreMap({ measures: [bar(0), bar(1), bar(2)], order: [0, 1, 0, 1, 2, 2] });
    let last = -1;
    for (let p = 0; p <= m.length; p += 0.01) {
      const u = m.unrolledAt(p);
      expect(u >= last - 1e-9).toBe(true); last = u;
      expect(Math.abs(m.performedAtUnrolled(u) - p) < 1e-6).toBe(true);
    }
    near(m.unrolledAt(m.length), m.travel);
  });

  it('a tap stays in the current pass; outside it, the closest pass is used', () => {
    const m = new ScoreMap({ measures: [bar(0), bar(1), bar(2)], order: [0, 1, 0, 1, 2] });
    near(m.performedAtX(30, 2), 1);
    near(m.performedAtX(30, 10), 9);
    near(m.performedAtX(230, 2), 17);
    near(m.performedAtX(-500, 10), 8);
  });

  it('displaced onset does not pull the playhead back; bad input is refused', () => {
    const odd = { ...bar(0), onsets: [{ at: 0, x: 10 }, { at: 1, x: 40 }, { at: 1.5, x: 35 }, { at: 2, x: 60 }] };
    const m = new ScoreMap({ measures: [odd] });
    for (let p = 0.01; p <= 4; p += 0.01) expect(m.xAt(p) >= m.xAt(p - 0.01) - 1e-9).toBe(true);
    expect(() => new ScoreMap({ measures: [] })).toThrow();
    expect(() => new ScoreMap({ measures: [bar(0)], order: [0, 3] })).toThrow();
  });
});
