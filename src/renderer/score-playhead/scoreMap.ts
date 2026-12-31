/**
 * ScoreMap ties three coordinates together. All musical positions are in quarter notes.
 *
 *   performed  position in the performance, repeats written out (what the playback clock reports)
 *   x          pixel position on the single engraved line, where a repeated bar exists only once
 *   unrolled   distance the playhead has travelled in pixels, never decreasing with `performed`
 *
 * It knows nothing about OSMD, Tone.js or React.
 */

export interface MeasureGeometry {
  /** Length in quarter notes. A pickup bar gives its real length, not the time signature's. */
  length: number;
  /** x of the first thing after clef, key and time signature. Used when nothing starts on beat 0. */
  xStart: number;
  /** x of the closing barline. */
  xEnd: number;
  /** One entry per distinct onset in the bar, over all staves: offset from the bar start, and x. */
  onsets: ReadonlyArray<{ at: number; x: number }>;
}

export interface ScoreGeometry {
  measures: ReadonlyArray<MeasureGeometry>;
  /**
   * Indices into `measures` in the order they are PLAYED, e.g. [0,1,0,2] for a first and second ending.
   * Omit it when the app plays the bars once, straight through.
   */
  order?: ReadonlyArray<number>;
}

interface Key { performed: number; unrolled: number; x: number }
interface Pass { fromPerformed: number; toPerformed: number; keys: Key[] }

export interface MeasureAt {
  /** Index into `measures`. */
  index: number;
  /** Position in the played order. */
  step: number;
  /** 1 the first time this bar is played, 2 the second time, and so on. */
  pass: number;
  /** Quarter notes since the start of the bar. */
  offset: number;
}

const EPS = 1e-6;

export class ScoreMap {
  /** Total performed length in quarter notes. */
  readonly length: number;
  /** Total distance travelled in pixels. */
  readonly travel: number;
  readonly order: ReadonlyArray<number>;
  private readonly passes: Pass[] = [];
  private readonly starts: number[] = [];

  constructor(geometry: ScoreGeometry) {
    const { measures } = geometry;
    const order = geometry.order ?? measures.map((_, i) => i);
    if (order.length === 0) throw new Error('ScoreMap: the score has no measures');
    this.order = order;

    let performed = 0;
    let unrolled = 0;
    let pass: Pass | undefined;
    order.forEach((index, step) => {
      const m = measures[index];
      if (!m) throw new Error(`ScoreMap: order[${step}] = ${index}, but there are ${measures.length} measures`);
      if (!(m.length > 0)) throw new Error(`ScoreMap: measure ${index} has length ${m.length}`);
      this.starts.push(performed);

      if (!pass) this.passes.push((pass = { fromPerformed: performed, toPerformed: performed, keys: [] }));
      const current: Pass = pass;
      const add = (at: number, x: number) => {
        const last = current.keys[current.keys.length - 1];
        // Engraving can put a later onset slightly left of an earlier one (displaced voices).
        // Clamping keeps the playhead from ever moving backwards inside a pass.
        const xx = last ? Math.max(x, last.x) : x;
        if (last && at - last.performed < EPS) return;
        if (last) unrolled += xx - last.x;
        current.keys.push({ performed: at, unrolled, x: xx });
      };

      const onsets = [...m.onsets].filter(o => o.at > -EPS && o.at < m.length - EPS).sort((a, b) => a.at - b.at);
      if (!onsets[0] || onsets[0].at > EPS) add(performed, m.xStart);
      for (const o of onsets) add(performed + Math.max(0, o.at), o.x);

      performed += m.length;
      if (order[step + 1] !== index + 1) {
        // A jump follows, or the end: run on to the barline, then start a new pass.
        add(performed, m.xEnd);
        current.toPerformed = performed;
        pass = undefined;
      }
    });
    this.length = performed;
    this.travel = unrolled;
  }

  clamp(performed: number): number {
    return Number.isFinite(performed) ? Math.min(this.length, Math.max(0, performed)) : 0;
  }

  /** Where the playhead stands on the engraved line at a performed position. */
  xAt(performed: number): number {
    const p = this.clamp(performed);
    return interpolate(this.passes[this.passAt(p)]!.keys, p, 'performed', 'x');
  }

  unrolledAt(performed: number): number {
    const p = this.clamp(performed);
    return interpolate(this.passes[this.passAt(p)]!.keys, p, 'performed', 'unrolled');
  }

  /** Inverse of `unrolledAt`. Dragging works in this space, so a drag can cross a repeat in either direction. */
  performedAtUnrolled(unrolled: number): number {
    const u = Math.min(this.travel, Math.max(0, unrolled));
    const i = findLast(this.passes, p => p.keys[0]!.unrolled <= u + EPS);
    return interpolate(this.passes[Math.max(0, i)]!.keys, u, 'unrolled', 'performed');
  }

  /**
   * The performed position for a point on the engraved line. A bar inside a repeat is played more than
   * once: the pass that `near` lies in wins, otherwise the closest pass that contains the point.
   */
  performedAtX(x: number, near: number): number {
    const here = this.passAt(this.clamp(near));
    let best = 0;
    let bestCost = Infinity;
    this.passes.forEach((pass, i) => {
      const first = pass.keys[0]!.x;
      const last = pass.keys[pass.keys.length - 1]!.x;
      const outside = x < first ? first - x : x > last ? x - last : 0;
      const cost = outside * 1e6 + Math.abs(i - here);
      if (cost < bestCost) {
        bestCost = cost;
        best = interpolate(pass.keys, Math.min(last, Math.max(first, x)), 'x', 'performed');
      }
    });
    return best;
  }

  measureAt(performed: number): MeasureAt {
    const p = this.clamp(performed);
    const step = Math.max(0, findLast(this.starts, s => s <= p + EPS));
    const index = this.order[step]!;
    let pass = 0;
    for (let i = 0; i <= step; i++) if (this.order[i] === index) pass++;
    return { index, step, pass, offset: p - this.starts[step]! };
  }

  /** Performed position at which a step of the played order begins. */
  startOfStep(step: number): number {
    return this.starts[Math.min(this.starts.length - 1, Math.max(0, step))]!;
  }

  private passAt(performed: number): number {
    return Math.max(0, findLast(this.passes, p => p.fromPerformed <= performed + EPS));
  }
}

/** Last index for which `test` holds, in a list where it holds for a prefix. -1 if none. */
function findLast<T>(list: ReadonlyArray<T>, test: (item: T) => boolean): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (test(list[mid]!)) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function interpolate(keys: Key[], value: number, from: keyof Key, to: keyof Key): number {
  const i = Math.min(keys.length - 1, Math.max(0, findLast(keys, k => k[from] <= value)));
  const a = keys[i]!;
  const b = keys[i + 1];
  if (!b || b[from] === a[from]) return a[to];
  const t = Math.min(1, Math.max(0, (value - a[from]) / (b[from] - a[from])));
  return a[to] + (b[to] - a[to]) * t;
}
