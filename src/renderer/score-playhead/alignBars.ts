/**
 * Decide how long each engraved bar really lasts in the playback MIDI.
 *
 * The two can disagree: the exported arrangement fills a pickup, or a bar split by a repeat sign, up to a
 * whole bar with rests, while the MIDI keeps its real length. Taking the engraved lengths as they are would
 * put the playhead ahead of the sound from that bar on.
 */
export interface NotatedBar {
  /** Engraved length in quarter notes. */
  length: number;
  /** Offsets at which a note is struck: no rests, tied continuations or grace notes. */
  struck: ReadonlyArray<number>;
  /** Shorter lengths the bar may have: where the closing rests begin. */
  possibleLengths: ReadonlyArray<number>;
}

interface State { end: number; cost: number; length: number; previous: State | null }

const TOLERANCE = 0.03;
const BEAM = 48;
/** Keeps a bar at its engraved length unless the notes speak against it. */
const SHORTENING = 0.5;

/** Returns one length per bar. `onsets` are the MIDI note onsets in quarter notes. */
export function alignBars(bars: ReadonlyArray<NotatedBar>, onsets: Iterable<number>): number[] {
  const played = [...new Set(onsets)].sort((a, b) => a - b);
  let states: State[] = [{ end: 0, cost: 0, length: 0, previous: null }];
  for (const bar of bars) {
    const next = new Map<number, State>();
    for (const state of states) {
      for (const length of [bar.length, ...bar.possibleLengths]) {
        const end = state.end + length;
        const cost = state.cost + mismatch(bar, state.end, end, played) + (length === bar.length ? 0 : SHORTENING);
        const key = Math.round(end * 1000);
        const known = next.get(key);
        if (!known || cost < known.cost) next.set(key, { end, cost, length, previous: state });
      }
    }
    states = [...next.values()].sort((a, b) => a.cost - b.cost).slice(0, BEAM);
  }
  // Notes still to come after the last bar mean that some bar was cut too short.
  const total = (state: State) => state.cost + played.length - lowerBound(played, state.end - TOLERANCE);
  const best = states.reduce((a, b) => (total(b) < total(a) ? b : a));
  const lengths: number[] = [];
  for (let state: State | null = best; state?.previous; state = state.previous) lengths.unshift(state.length);
  return lengths;
}

/** Engraved notes the MIDI does not play in this span, plus played notes the bar does not show. */
function mismatch(bar: NotatedBar, start: number, end: number, played: number[]): number {
  let cost = 0;
  for (const at of bar.struck) if (!near(played, start + at)) cost++;
  for (let i = lowerBound(played, start - TOLERANCE); i < played.length && played[i]! < end - TOLERANCE; i++) {
    const at = played[i]! - start;
    if (!bar.struck.some(s => Math.abs(s - at) <= TOLERANCE)) cost++;
  }
  return cost;
}

function near(sorted: number[], value: number): boolean {
  const i = lowerBound(sorted, value - TOLERANCE);
  return i < sorted.length && sorted[i]! <= value + TOLERANCE;
}

function lowerBound(sorted: number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
