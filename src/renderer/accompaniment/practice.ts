import type { CompiledAccompaniment } from "./score";

/** Preset timing only. These points never consume microphone evidence. */
export interface TempoPoint { quarter: number; bpm: number; ramp: boolean; pause: number }
export interface PracticeSettings {
  end: number; rounds: number; rest: number; increment: number;
  soloLevel: number; accompanimentLevel: number; timedFermatas?: boolean; tempo: TempoPoint[];
}
export const DEFAULT_PRACTICE: PracticeSettings = {
  end: 0, rounds: 1, rest: 2, increment: 0, soloLevel: 0, accompanimentLevel: 1, tempo: [],
};
export function validatePractice(value: PracticeSettings, start: number, duration: number): void {
  if (value.timedFermatas && !value.tempo.length) throw Error("請先設定速度圖，才可指定延長記號的預設時值。");
  if (![value.end, value.rounds, value.rest, value.increment, value.soloLevel, value.accompanimentLevel, start, duration].every(Number.isFinite) ||
    start < 0 || start >= duration || value.end <= start || value.end > duration ||
    !Number.isInteger(value.rounds) || value.rounds < 1 || value.rounds > 20 ||
    value.rest < 0 || value.rest > 60 || value.increment < 0 || value.increment > 30 ||
    value.soloLevel < 0 || value.soloLevel > 1 || value.accompanimentLevel < 0 || value.accompanimentLevel > 1)
    throw Error("段落、輪數、休息或聲部音量超出範圍。");
}
export function measureStarts(score: CompiledAccompaniment): Array<{ label: string; quarter: number }> {
  if (score.measures) return score.measures.map(m => ({label:`${m.label}（展開順序 ${m.occurrence + 1}）`,quarter:m.quarter}));
  const entries = new Map<string, { label: string; quarter: number }>();
  for (const note of [...score.solo, ...score.accompaniment]) {
    const key = `${note.measure}:${note.occurrence}`;
    const previous = entries.get(key);
    if (!previous || note.quarter < previous.quarter)
      entries.set(key, { label: `${note.measure}（展開順序 ${note.occurrence + 1}）`, quarter: note.quarter });
  }
  return [...entries.values()].sort((a, b) => a.quarter - b.quarter);
}

/** Integral of linear BPM in score-quarter coordinates; pauses precede a beat.
 * note-off at a pause uses the arrival time, note-on uses the departure time.
 */
export class PresetClock {
  private points: TempoPoint[];
  constructor(readonly duration: number, bpm: number, points: TempoPoint[] = []) {
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(bpm) || bpm < 30 || bpm > 240 || points.length > 256)
      throw Error("預設速度圖無效。");
    this.points = points.map(p => ({ ...p })).sort((a, b) => a.quarter - b.quarter);
    for (const [i, p] of this.points.entries()) {
      if (![p.quarter, p.bpm, p.pause].every(Number.isFinite) || typeof p.ramp !== "boolean" ||
        p.quarter < 0 || p.quarter >= duration || p.bpm < 30 || p.bpm > 240 || p.pause < 0 || p.pause > 30 ||
        (i > 0 && p.quarter === this.points[i - 1].quarter)) throw Error("速度圖拍點重複或數值超出範圍。");
    }
    if (this.points[0]?.quarter !== 0) this.points.unshift({ quarter: 0, bpm, ramp: false, pause: 0 });
  }
  at(quarter: number, afterPause = true): number {
    const q = Math.max(0, Math.min(this.duration, quarter));
    let seconds = 0;
    for (let i = 0; i < this.points.length; i++) {
      const p = this.points[i], next = this.points[i + 1];
      if (p.quarter > q) break;
      if (p.quarter < q || afterPause) seconds += p.pause;
      const length = Math.min(q, next?.quarter ?? this.duration) - p.quarter;
      if (length <= 0) break;
      const slope = p.ramp && next ? (next.bpm - p.bpm) / (next.quarter - p.quarter) : 0;
      seconds += Math.abs(slope) < 1e-10 ? 60 * length / p.bpm : 60 / slope * Math.log((p.bpm + slope * length) / p.bpm);
    }
    return seconds;
  }
  quarter(seconds: number): number {
    let low = 0, high = this.duration;
    for (let i = 0; i < 48; i++) {
      const middle = (low + high) / 2;
      if (this.at(middle) <= seconds) low = middle; else high = middle;
    }
    return low;
  }
  bpmAt(quarter: number): number {
    let index = 0;
    for (let i = 1; i < this.points.length && this.points[i].quarter <= quarter; i++) index = i;
    const p = this.points[index], next = this.points[index + 1];
    return p.ramp && next ? p.bpm + (next.bpm - p.bpm) * (quarter - p.quarter) / (next.quarter - p.quarter) : p.bpm;
  }
}
