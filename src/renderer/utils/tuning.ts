/** Equal temperament; MIDI/score identity never changes with concert pitch. */
export function safeTuning(hz: number = 440): number { return Number.isFinite(hz) && hz >= 380 && hz <= 470 ? hz : 440; }
export function midiHz(midi: number, a4 = 440): number { return safeTuning(a4) * 2 ** ((midi - 69) / 12); }
export function frequencyMidi(hz: number, a4 = 440): number { return hz > 0 && Number.isFinite(hz) ? 69 + 12 * Math.log2(hz / safeTuning(a4)) : NaN; }
