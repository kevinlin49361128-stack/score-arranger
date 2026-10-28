import type { AccompanimentNote } from './score';

interface StableRun {
  midi: number;
  first: number;
  last: number;
  frames: number;
}
export interface Reentry {
  index: number;
  quarter: number;
  time: number;
  qps: number;
  previousQuarter: number;
  previousTime: number;
}

/** Bounded local reentry after output is already muted. No score-global search,
 * octave folding, future audio or repeated-pitch inference. */
export class PauseRecovery {
  private current: StableRun | null = null;
  private previous: StableRun | null = null;
  rejected = false;

  constructor(
    private notes: readonly AccompanimentNote[],
    private cursor: number,
    private initialQps: number,
    readonly since: number,
    readonly quarter: number,
  ) {}

  update(midi: number | null, clarity: number, rms: number, time: number): Reentry | null {
    if (midi === null || clarity < .85 || rms < .003) {
      if (this.current && time - this.current.last > .14) {
        this.current = null;
        this.previous = null;
      }
      return null;
    }
    if (!this.current || Math.abs(this.current.midi - midi) > .6 || time - this.current.last > .14) {
      this.previous = this.current && this.stable(this.current) ? this.current : null;
      this.current = { midi, first: time, last: time, frames: 1 };
    } else {
      this.current.last = time;
      this.current.frames++;
    }
    // A stable conflicting pitch must not be ignored until a later repeated
    // motif happens to resemble the old cursor. Stop for explicit repositioning.
    if (this.stable(this.current) && !this.notes.slice(this.cursor, this.cursor + 6).some(
      note => note.pitches.length === 1 && Math.abs(note.pitches[0] - this.current!.midi) <= .6,
    )) {
      this.rejected = true;
      return null;
    }
    if (!this.previous || !this.stable(this.current)) return null;
    const matches: Reentry[] = [];
    for (let i = this.cursor; i < Math.min(this.cursor + 5, this.notes.length - 1); i++) {
      const a = this.notes[i], b = this.notes[i + 1];
      if (a.fermata || b.fermata || a.pitches.length !== 1 || b.pitches.length !== 1 || a.pitches[0] === b.pitches[0]) continue;
      if (Math.abs(a.pitches[0] - this.previous.midi) > .6 || Math.abs(b.pitches[0] - this.current.midi) > .6) continue;
      const interval = this.current.first - this.previous.first;
      const qps = (b.quarter - a.quarter) / interval;
      if (interval < .06 || qps < this.initialQps * .5 || qps > this.initialQps * 2) continue;
      matches.push({ index: i + 1, quarter: b.quarter, time: this.current.first, qps,
        previousQuarter: a.quarter, previousTime: this.previous.first });
    }
    return matches.length === 1 ? matches[0] : null;
  }

  private stable(run: StableRun): boolean {
    return run.frames >= 3 && run.last - run.first >= .039;
  }
}
