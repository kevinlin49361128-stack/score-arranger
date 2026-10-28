import { describe, expect, it } from "vitest";
import { AdaptiveFollower, resolveSupportedPitch } from "./follower";
import type { AudioFrame } from "./audio";
import type { AccompanimentNote } from "./score";

function note(quarter: number, pitch: number | null, duration = 1, extra: Partial<AccompanimentNote> = {}): AccompanimentNote {
	return { id: `n${quarter}`, sourceId: `source${quarter}`, occurrence: 0, measure: 1,
		quarter, duration, pitches: pitch === null ? [] : [pitch], velocity: 0.6, ...extra } as AccompanimentNote;
}
const scale = () => [note(0, 69), note(1, 71), note(2, 72), note(3, 74)];
function pitch(follower: AdaptiveFollower, midi: number | null, time: number, onset = false, clarity = 0.99) {
	return follower.observePitch(midi, clarity, time, onset, midi === null ? 0 : 0.1);
}
function sustain(follower: AdaptiveFollower, midi: number | null, start: number, end: number) {
	for (let time = start; time <= end + 1e-9; time += 0.02) pitch(follower, midi, time);
}
function audioFrame(sequence: number, firstSample: number, samples: Float32Array, rate = 48000): AudioFrame {
	let energy = 0;
	for (const sample of samples) energy += sample * sample;
	return { samples, sampleRate: rate, sequence, firstSample,
		centerTime: (firstSample + samples.length / 2) / rate,
		availableTime: (firstSample + samples.length) / rate,
		rms: Math.sqrt(energy / samples.length), onset: false };
}

describe("known-start causal pitch follower", () => {
	it("validates score order, clock, overlaps and duplicate identities", () => {
		for (const notes of [[], [note(1, 69), note(0, 71)], [note(0, 69, 2), note(1, 71)], [note(0, 69), note(1, 71, 1, { id: "n0" })]])
			expect(() => new AdaptiveFollower(notes, 120, 0, 1)).toThrow();
		expect(() => new AdaptiveFollower(scale(), NaN, 0, 1)).toThrow();
		expect(() => new AdaptiveFollower(scale(), 120, 4, 1)).toThrow();
	});
	it("does not acquire during count-in or move q0 after the first detector delay", () => {
		const follower = new AdaptiveFollower(scale(), 120, 0, 1);
		expect(pitch(follower, 69, 0.8).status).toBe("countin");
		pitch(follower, 69, 1.03);
		const result = pitch(follower, 69, 1.05);
		expect(result.status).toBe("tracking");
		expect(result.anchorTime).toBe(1);
		expect(result.anchorQuarter).toBe(0);
		expect(result.quarter).toBeCloseTo(0.1);
	});
	it("constant tempo notes use first supporting frame as the phase anchor", () => {
		const follower = new AdaptiveFollower(scale(), 120, 0, 0);
		sustain(follower, 69, 0, 0.48);
		pitch(follower, 71, 0.5);
		const result = pitch(follower, 71, 0.52);
		expect(result.status).toBe("tracking");
		expect(result.anchorTime).toBeCloseTo(0.5);
		expect(result.anchorQuarter).toBe(1);
		expect(result.bpm).toBeCloseTo(120);
		expect(result.quarter).toBeCloseTo(1.04);
	});
	it("an 8-quarter long note never becomes a position plateau", () => {
		const follower = new AdaptiveFollower([note(0, 69, 8), note(8, 71)], 120, 0, 0);
		sustain(follower, 69, 0, 3.98);
		expect(follower.tick(3.99).status).toBe("tracking");
		pitch(follower, 71, 4);
		expect(pitch(follower, 71, 4.02).anchorQuarter).toBe(8);
	});
	it("notated long rest is supported only while fresh silent capture continues", () => {
		const follower = new AdaptiveFollower([note(0, 69), note(1, null, 8), note(9, 71)], 120, 0, 0);
		sustain(follower, 69, 0, 0.48);
		sustain(follower, null, 0.5, 4.48);
		expect(follower.tick(4.49).reason).toBe("notated_rest");
		pitch(follower, 71, 4.5);
		expect(pitch(follower, 71, 4.52).anchorQuarter).toBe(9);
	});
	it("continued same pitch cannot consume repeated notes without another attack", () => {
		const follower = new AdaptiveFollower([note(0, 69), note(1, 69), note(2, 71)], 120, 0, 0);
		sustain(follower, 69, 0, 1.1);
		expect(follower.tick(1.11).status).toBe("hold");
	});
	it("a repeated-pitch attack needs two frames, the second need not repeat onset=true", () => {
		const follower = new AdaptiveFollower([note(0, 69), note(1, 69), note(2, 71)], 120, 0, 0);
		sustain(follower, 69, 0, 0.48);
		pitch(follower, 69, 0.5, true);
		const result = pitch(follower, 69, 0.52);
		expect(result.anchorQuarter).toBe(1);
		expect(result.anchorTime).toBe(0.5);
	});
	it("a lone pitch glitch does not advance and clean sustain recovers", () => {
		const follower = new AdaptiveFollower(scale(), 120, 0, 0);
		sustain(follower, 69, 0, 0.3);
		pitch(follower, 71, 0.32);
		const result = pitch(follower, 69, 0.34);
		expect(result.anchorQuarter).toBe(0);
		expect(result.status).toBe("tracking");
	});
	it("subharmonic octaves and a missed sounding note do not silently advance", () => {
		for (const bad of [57, 72]) {
			const follower = new AdaptiveFollower(scale(), 120, 0, 0);
			sustain(follower, 69, 0, 0.3);
			sustain(follower, bad, 0.32, 0.82);
			expect(follower.tick(0.84).status).toBe("hold");
			expect(follower.tick(0.84).anchorQuarter).toBe(0);
		}
	});
	it("low clarity cannot confirm even a correct pitch", () => {
		const follower = new AdaptiveFollower(scale(), 120, 0, 0);
		for (let time = 0; time < 0.6; time += 0.02) pitch(follower, 69, time, false, 0.4);
		expect(follower.tick(0.6).status).toBe("hold");
		expect(follower.tick(0.6).reason).toBe("start_not_confirmed");
	});
	it("no audio, including inside a rest, expires without another callback", () => {
		const follower = new AdaptiveFollower([note(0, null, 8)], 120, 0, 0);
		pitch(follower, null, 0);
		expect(follower.tick(0.15).status).toBe("coast");
		expect(follower.tick(0.31).status).toBe("hold");
	});
	it("hold is terminal, and an explicit new start creates a new follower", () => {
		const follower = new AdaptiveFollower(scale(), 120, 0, 0);
		follower.tick(1);
		pitch(follower, 69, 1.01);
		expect(pitch(follower, 69, 1.03).status).toBe("hold");
		const retry = new AdaptiveFollower(scale(), 120, 1, 2);
		pitch(retry, 71, 2);
		expect(pitch(retry, 71, 2.02).status).toBe("tracking");
	});
	it("fermata holds at the end rather than running into the next note", () => {
		const follower = new AdaptiveFollower([note(0, 69, 1, { fermata: true }), note(1, 71)], 120, 0, 0);
		sustain(follower, 69, 0, 0.48);
		expect(pitch(follower, 71, 0.5).reason).toBe("fermata_manual_restart");
	});
	it("finishes only after the final supported event", () => {
		const follower = new AdaptiveFollower([note(0, 69)], 120, 0, 0);
		sustain(follower, 69, 0, 0.5);
		expect(follower.tick(0.51).status).toBe("ended");
	});
	it("a start inside a sustain preserves the explicitly chosen quarter", () => {
		const follower = new AdaptiveFollower([note(0, 69, 4), note(4, 71)], 120, 2, 0);
		pitch(follower, 69, 0.02);
		const result = pitch(follower, 69, 0.04);
		expect(result.anchorQuarter).toBe(2);
		expect(result.anchorTime).toBe(0);
	});
	it("vibrato around the absolute reference pitch remains supported", () => {
		const follower = new AdaptiveFollower([note(0, 69, 4)], 120, 0, 0);
		for (let i = 0; i < 60; i++) pitch(follower, 69 + 0.3 * Math.sin(i * 0.4), i * 0.02);
		expect(follower.tick(1.2).status).toBe("tracking");
	});
	it("gradual tempo change updates slope independently of exact onset phase", () => {
		const notes = Array.from({ length: 12 }, (_, index) => note(index, 60 + index));
		const follower = new AdaptiveFollower(notes, 120, 0, 0);
		let time = 0;
		for (let i = 0; i < 10; i++) {
			const duration = 0.5 - 0.006 * i;
			sustain(follower, 60 + i, time, time + duration - 0.025);
			time += duration;
		}
		const result = follower.tick(time - 0.025);
		expect(result.status).toBe("tracking");
		expect(result.bpm).toBeGreaterThan(126);
		expect(result.bpm).toBeLessThan(137);
		expect(result.anchorQuarter).toBe(9);
	});
	it("one late pitch detection does not turn its next short IOI into a tempo jump", () => {
		const follower = new AdaptiveFollower([note(0, 78, 0.25), note(0.25, 71, 0.25), note(0.5, 74, 0.25), note(0.75, 78, 0.25), note(1, 83, 0.25)], 60, 0, 0);
		sustain(follower, 78, 0, 0.28);
		sustain(follower, 71, 0.3, 0.5);
		sustain(follower, 74, 0.52, 0.74);
		sustain(follower, null, 0.76, 0.84);
		sustain(follower, 78, 0.86, 0.94);
		pitch(follower, 83, 0.96);
		const result = pitch(follower, 83, 0.98);
		expect(result.status).toBe("tracking");
		expect(result.anchorQuarter).toBe(1);
		expect(result.bpm).toBeLessThan(85);
	});
	it("a truly implausible first attack interval still fails closed", () => {
		const follower = new AdaptiveFollower([note(0, 78, 0.25), note(0.25, 71, 0.25)], 60, 0, 0);
		sustain(follower, 78, 0, 0.06);
		pitch(follower, 71, 0.08);
		expect(pitch(follower, 71, 0.1).reason).toBe("implausible_attack_tempo");
	});
	it("different future observations cannot alter previously emitted states", () => {
		const a = new AdaptiveFollower(scale(), 120, 0, 0), b = new AdaptiveFollower(scale(), 120, 0, 0);
		const prefixA = [], prefixB = [];
		for (let i = 0; i < 20; i++) {
			prefixA.push(pitch(a, 69, i * 0.02));
			prefixB.push(pitch(b, 69, i * 0.02));
		}
		sustain(a, 71, 0.5, 0.8);
		sustain(b, 58, 0.5, 0.8);
		expect(prefixA).toEqual(prefixB);
	});
});

describe("actual Pitchy PCM processing", () => {
	it("long count-in accepts sequential capture without inventing a future processing time", () => {
		const follower = new AdaptiveFollower(scale(), 60, 0, 4.3);
		for (let i = 0; i < 100; i++) {
			const result = follower.update(audioFrame(i, i * 480, new Float32Array(2048)));
			expect(result.status).toBe("countin");
			expect(result.quarter).toBe(0);
		}
	});
	it("causally follows a generated four-note violin-range signal", () => {
		const rate = 48000, size = 2048, hop = 480;
		const follower = new AdaptiveFollower(scale(), 120, 0, 0);
		const pcm = new Float32Array(rate * 2);
		for (let i = 0; i < pcm.length; i++) {
			const index = Math.min(3, Math.floor(i / rate / 0.5));
			const frequency = 440 * 2 ** ((scale()[index].pitches[0] - 69) / 12);
			const local = i / rate - index * 0.5;
			const envelope = Math.min(1, local / 0.008, (0.5 - local) / 0.012);
			pcm[i] = 0.16 * envelope * (Math.sin(2 * Math.PI * frequency * local) + 0.3 * Math.sin(4 * Math.PI * frequency * local));
		}
		let sequence = 0;
		const anchors: number[] = [];
		for (let first = 0; first + size <= pcm.length; first += hop) {
			const result = follower.update(audioFrame(sequence++, first, pcm.slice(first, first + size), rate));
			expect(result.status).not.toBe("hold");
			if (result.reason === "confirmed_attack") anchors.push(result.anchorQuarter);
		}
		expect(new Set(anchors)).toEqual(new Set([0, 1, 2, 3]));
		const result = follower.tick(1.99);
		expect(result.bpm).toBeGreaterThan(116);
		expect(result.bpm).toBeLessThan(124);
		expect(Math.abs(result.anchorTime - 1.5)).toBeLessThan(0.035);
	});
	it("rejects sequence gaps, sample-clock changes and non-finite PCM", () => {
		for (const corrupt of [
			(frame: AudioFrame) => ({ ...frame, discontinuity: true }),
			(frame: AudioFrame) => ({ ...frame, sequence: 3 }),
			(frame: AudioFrame) => ({ ...frame, firstSample: 3000 }),
			(frame: AudioFrame) => ({ ...frame, samples: new Float32Array(2048).fill(NaN) }),
		]) {
			const follower = new AdaptiveFollower(scale(), 120, 0, 0);
			follower.update(audioFrame(0, 0, new Float32Array(2048)));
			expect(follower.update(corrupt(audioFrame(1, 480, new Float32Array(2048)))).status).toBe("hold");
		}
	});
	it("rejects old frames after an independently observed clock timeout", () => {
		const follower = new AdaptiveFollower(scale(), 120, 0, 0);
		follower.tick(0.4);
		expect(follower.update(audioFrame(0, 0, new Float32Array(2048))).status).toBe("hold");
	});
	it("spectral support repairs bounded integer-period candidates only when lower fundamentals are absent", () => {
		const rate = 48000, expected = 71, frequency = 440 * 2 ** ((expected - 69) / 12);
		const signal = Float32Array.from({ length: 2048 }, (_, i) =>
			0.16 * Math.sin(2 * Math.PI * frequency * i / rate) + 0.07 * Math.sin(4 * Math.PI * frequency * i / rate));
		for (const multiple of [2, 3, 4, 5, 6, 7, 8])
			expect(resolveSupportedPitch(signal, rate, expected - 12 * Math.log2(multiple), [expected])).toBe(expected);
		expect(resolveSupportedPitch(signal, rate, expected - 12, [expected + 1])).toBeNull();
	});
	it("a true lower note with upper harmonics is not upgraded to the expected octave", () => {
		const rate = 48000, expected = 71, frequency = 440 * 2 ** ((expected - 12 - 69) / 12);
		const signal = Float32Array.from({ length: 2048 }, (_, i) =>
			0.16 * Math.sin(2 * Math.PI * frequency * i / rate) + 0.09 * Math.sin(4 * Math.PI * frequency * i / rate));
		expect(resolveSupportedPitch(signal, rate, expected - 12, [expected])).toBeNull();
		expect(resolveSupportedPitch(new Float32Array(2048), rate, expected - 12, [expected])).toBeNull();
	});
	it("spectral evidence cannot erase a strongly played adjacent wrong semitone", () => {
		const rate = 48000, expected = 76, wrongFrequency = 440 * 2 ** ((expected + 1 - 69) / 12);
		const signal = Float32Array.from({ length: 2048 }, (_, i) =>
			0.16 * Math.sin(2 * Math.PI * wrongFrequency * i / rate));
		expect(resolveSupportedPitch(signal, rate, expected - 12 * Math.log2(6), [expected])).toBeNull();
	});
	it("low violin notes use non-overlapping adjacent-semitone checks", () => {
		const rate = 48000, expected = 66, frequency = 440 * 2 ** ((expected - 69) / 12);
		const make = (frequency: number) => Float32Array.from({ length: 2048 }, (_, i) =>
			0.16 * Math.sin(2 * Math.PI * frequency * i / rate) + 0.07 * Math.sin(4 * Math.PI * frequency * i / rate));
		expect(resolveSupportedPitch(make(frequency), rate, expected - 12 * Math.log2(3), [expected])).toBe(expected);
		expect(resolveSupportedPitch(make(frequency * 2 ** (1 / 12)), rate, expected - 12 * Math.log2(3), [expected])).toBeNull();
	});
	it("changing future PCM leaves every earlier emitted state unchanged", () => {
		const rate = 48000, size = 2048, prefixEnd = rate / 2;
		const source = Float32Array.from({ length: rate }, (_, i) => 0.16 * Math.sin(2 * Math.PI * (i < prefixEnd ? 440 : 493.88) * i / rate));
		const altered = source.slice();
		for (let i = prefixEnd; i < altered.length; i++) altered[i] = 0.16 * Math.sin(2 * Math.PI * 220 * i / rate);
		const replay = (pcm: Float32Array) => {
			const follower = new AdaptiveFollower(scale(), 120, 0, 0), prefix = [];
			let sequence = 0;
			for (let first = 0; first + size <= pcm.length; first += 480) {
				const state = follower.update(audioFrame(sequence++, first, pcm.slice(first, first + size)));
				if (first + size <= prefixEnd) prefix.push(state);
			}
			return prefix;
		};
		const prefix = replay(source);
		expect(prefix.length).toBeGreaterThan(40);
		expect(replay(altered)).toEqual(prefix);
	});
});

describe("bounded single missed-note recovery", () => {
	const melody = () => [note(0, 69, 0.25), note(0.25, 71, 0.25), note(0.5, 73, 0.25), note(0.75, 74, 0.25), note(1, 76, 0.25)];
	function prepared(bpm = 120) {
		const follower = new AdaptiveFollower(melody(), bpm, 0, 0);
		sustain(follower, 69, 0, bpm === 120 ? 0.1 : 0.22);
		return follower;
	}
	it("requires two later distinct pitches and keeps pending phase unchanged", () => {
		const follower = prepared();
		sustain(follower, null, 0.12, 0.22);
		pitch(follower, 73, 0.25);
		const first = pitch(follower, 73, 0.27);
		expect(first.reason).toBe("single_note_recovery_pending");
		expect(first.anchorQuarter).toBe(0);
		expect(first.anchorTime).toBe(0);
		sustain(follower, 73, 0.29, 0.35);
		expect(pitch(follower, 74, 0.375).anchorQuarter).toBe(0);
		const result = pitch(follower, 74, 0.395);
		expect(result.status).toBe("tracking");
		expect(result.reason).toBe("confirmed_single_note_recovery");
		expect(result.anchorQuarter).toBe(0.75);
		expect(result.anchorTime).toBe(0.375);
		expect(result.bpm).toBeCloseTo(120);
	});
	it("wrong-pitch strings and a two-note skip cannot re-anchor", () => {
		for (const [first, second] of [[68, 77], [74, 76]]) {
			const follower = prepared();
			sustain(follower, null, 0.12, 0.22);
			sustain(follower, first, 0.25, 0.35);
			sustain(follower, second, 0.375, 0.615);
			expect(follower.tick(0.62).status).toBe("hold");
			expect(follower.tick(0.62).anchorQuarter).toBe(0);
		}
	});
	it("two repeated equal pitches are insufficient to disambiguate recovery", () => {
		const notes = melody(); notes[3] = { ...notes[3], pitches: [73] };
		const follower = new AdaptiveFollower(notes, 120, 0, 0);
		sustain(follower, 69, 0, 0.1);
		sustain(follower, null, 0.12, 0.22);
		sustain(follower, 73, 0.25, 0.61);
		expect(follower.tick(0.62).status).toBe("hold");
		expect(follower.tick(0.62).anchorQuarter).toBe(0);
	});
	it("a pending candidate never prolongs the original coast deadline", () => {
		const follower = prepared(60);
		sustain(follower, null, 0.24, 0.48);
		sustain(follower, 73, 0.5, 0.7);
		expect(follower.tick(0.71).status).toBe("hold");
		pitch(follower, 74, 0.75);
		expect(pitch(follower, 74, 0.77).status).toBe("hold");
		expect(follower.tick(0.77).anchorQuarter).toBe(0);
	});
	it("contradictory order resets the second-note consecutive evidence", () => {
		const follower = prepared();
		sustain(follower, null, 0.12, 0.22);
		sustain(follower, 73, 0.25, 0.35);
		pitch(follower, 74, 0.375);
		pitch(follower, 73, 0.395);
		expect(pitch(follower, 74, 0.415).anchorQuarter).toBe(0);
	});
});

describe('opt-in silent recovery',()=>{
 const melody=()=>[69,71,73,74,76,78].map((p,i)=>note(i*.25,p,.25));
 it('requires two later pitches, ignores octave ambiguity as evidence, then resumes',()=>{
  const f=new AdaptiveFollower(melody(),60,0,0,{silentRecovery:true});
  sustain(f,69,0,.22);sustain(f,null,.24,.48);sustain(f,73,.5,.58);
  expect(f.tick(.58).status).toBe('recovering');
  sustain(f,61,.6,.7);expect(f.tick(.7).anchorQuarter).toBe(0);
  pitch(f,74,.75);const result=pitch(f,74,.77);
  expect(result.status).toBe('tracking');expect(result.anchorQuarter).toBe(.75);
 });
 it('never accepts an octave-only sequence and has a finite silent deadline',()=>{
  const f=new AdaptiveFollower(melody(),60,0,0,{silentRecovery:true});
  sustain(f,69,0,.22);sustain(f,null,.24,.48);sustain(f,73,.5,.58);sustain(f,61,.6,1.5);
  expect(f.tick(1.5).status).toBe('hold');expect(f.tick(1.5).anchorQuarter).toBe(0);
 });
});

it('pause reentry freezes position and expires after eight seconds with fresh silence',()=>{
 const f=new AdaptiveFollower(scale(),120,0,0,{silentRecovery:true});
 sustain(f,69,0,.3);sustain(f,null,.32,1);const frozen=f.tick(1).quarter;
 expect(f.tick(1).status).toBe('recovering');
 sustain(f,null,1.02,9);const stopped=f.tick(9);
 expect(stopped.status).toBe('hold');expect(stopped.reason).toBe('pause_reentry_expired');expect(stopped.quarter).toBe(frozen);
});
