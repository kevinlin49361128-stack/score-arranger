import type { PitchSample } from "./pitchMonitor";
import type { MelodyPitch, FollowResult } from "./scoreFollower";
/** Streaming, banded edit-DTW. A new onset advances equal-pitch notes; a sustain does not. */
export class OnlineScoreFollower {
	private costs: number[] = [];
	private seen = -Infinity;
	private pitch: number | null = null;
	private lastOnset = -Infinity;
	private silentSince: number | null = null;
	private index = 0;
	private matched = 0;
	constructor(private melody: MelodyPitch[]) {}
	update(samples: PitchSample[], hint: number): FollowResult {
		if (!this.melody.length) return { measure: hint, confidence: 0 };
		if (!this.costs.length) {
			this.index = Math.max(
				0,
				this.melody.findIndex((n) => n.measure >= hint),
			);
			this.costs = Array(this.melody.length + 1).fill(Infinity);
			this.costs[this.index] = 0;
		}
		let active = false;
		for (const sample of samples) {
			if (!Number.isFinite(sample.t) || sample.t <= this.seen) continue;
			this.seen = sample.t;
			if (
				sample.midi === null ||
				!Number.isFinite(sample.midi) ||
				!Number.isFinite(sample.clarity) ||
				sample.clarity < 0.85
			) {
				this.silentSince ??= sample.t;
				continue;
			}
			active = true;
			// Debounce repeated attacks, not changes of pitch. A dropped frame is
			// not a release; require a sustained gap before restarting the same note.
			const resumed =
				this.silentSince !== null && sample.t - this.silentSince >= 80;
			const onset =
				sample.midi !== this.pitch ||
				((resumed || sample.onset === true) && sample.t - this.lastOnset >= 50);
			this.silentSince = null;
			this.pitch = sample.midi;
			if (!onset) continue;
			this.lastOnset = sample.t;
			const next = Array(this.costs.length).fill(Infinity);
			const lo = Math.max(1, this.index - 3),
				hi = Math.min(this.melody.length, this.index + 8);
			for (let j = lo; j <= hi; j++) {
				const difference = Math.abs(sample.midi - this.melody[j - 1].midi) % 12;
				const cost = Math.min(difference, 12 - difference) / 3;
				next[j] = Math.min(
					this.costs[j - 1] + cost,
					this.costs[j] + 0.9,
					next[j - 1] + 0.9,
				);
			}
			let best = lo;
			for (let j = lo; j <= hi; j++) if (next[j] < next[best]) best = j;
			const floor = next[best];
			if (!Number.isFinite(floor)) continue;
			this.matched = Math.max(0, 1 - Math.min(1, floor));
			if (this.matched < 0.5) continue;
			this.costs = next.map((v) => v - floor);
			this.index = best;
		}
		return {
			measure: this.melody[Math.max(0, this.index - 1)]?.measure ?? hint,
			confidence: active ? this.matched : 0,
		};
	}
}
