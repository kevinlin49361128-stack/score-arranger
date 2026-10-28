import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderDemo } from "./demo";
import type { AccompanimentNote, CompiledAccompaniment } from "./score";

class MemoryAudioBuffer {
	readonly length: number;
	readonly sampleRate: number;
	readonly numberOfChannels: number;
	readonly duration: number;
	private readonly channels: Float32Array[];
	constructor(options: AudioBufferOptions) {
		this.length = options.length;
		this.sampleRate = options.sampleRate;
		this.numberOfChannels = options.numberOfChannels ?? 1;
		this.duration = this.length / this.sampleRate;
		this.channels = Array.from({ length: this.numberOfChannels }, () => new Float32Array(this.length));
	}
	getChannelData(channel: number): Float32Array { return this.channels[channel]; }
}

function note(quarter: number, duration: number, pitch: number): AccompanimentNote {
	return { id: `n${quarter}`, sourceId: `n${quarter}`, occurrence: 0, measure: "1", quarter, duration, pitches: [pitch], velocity: 80 };
}
function score(notes: AccompanimentNote[] = [note(4, 2, 79)], duration = 6): CompiledAccompaniment {
	return { title: "synthetic test", bpm: 100, duration, solo: notes, accompaniment: [], parts: [], warnings: [] };
}
function rms(data: Float32Array, beginning: number, end: number): number {
	let power = 0;
	for (let i = beginning; i < end; i++) power += data[i] * data[i];
	return Math.sqrt(power / (end - beginning));
}

beforeEach(() => vi.stubGlobal("AudioBuffer", MemoryAudioBuffer));
afterEach(() => vi.unstubAllGlobals());

describe("synthetic accompaniment input", () => {
	it("restarts G5 at q4.25 and retains exactly the remaining 1.75 quarters", () => {
		const buffer = renderDemo(score(), 100, 4.25, 48000), data = buffer.getChannelData(0);
		const remaining = Math.round(1.75 * 60 / 100 * 48000);
		expect(buffer.numberOfChannels).toBe(1);
		expect(data).toBeInstanceOf(Float32Array);
		expect(rms(data, 0, 2048)).toBeGreaterThan(0.09);
		expect(rms(data, remaining - 4096, remaining - 2048)).toBeGreaterThan(0.09);
		expect(data.slice(remaining).every(value => value === 0)).toBe(true);
		expect(buffer.duration).toBeCloseTo(1.15, 4);
	});
	it("applies a new attack and a bounded release to a clipped sustain", () => {
		const rate = 48000, data = renderDemo(score(), 100, 4.25, rate).getChannelData(0);
		const frequency = 440 * 2 ** ((79 - 69) / 12);
		expect(data[0]).toBe(0);
		for (const i of [1, 48, 144]) {
			const expected = 0.15 * i / (rate * 0.006) * (Math.sin(2 * Math.PI * frequency * i / rate) + 0.25 * Math.sin(4 * Math.PI * frequency * i / rate));
			expect(data[i]).toBeCloseTo(expected, 7);
		}
		const remaining = Math.round(1.75 * 60 / 100 * rate);
		expect(rms(data, remaining - 48, remaining)).toBeLessThan(0.01);
	});
	it("never includes notes ending before or exactly at the selected start", () => {
		const remaining = note(4, 2, 79);
		const withPast = score([note(0, 1, 60), note(3, 1, 62), remaining]);
		expect(renderDemo(withPast, 100, 4.25, 8000).getChannelData(0))
			.toEqual(renderDemo(score([remaining]), 100, 4.25, 8000).getChannelData(0));
		const atBoundary = score([note(0, 4, 60), note(4, 2, 79)]);
		expect(renderDemo(atBoundary, 100, 4, 8000).getChannelData(0))
			.toEqual(renderDemo(score(), 100, 4, 8000).getChannelData(0));
	});
	it("keeps notated silence before a later note and leaves the tail silent", () => {
		const data = renderDemo(score([note(5, 1, 79)]), 100, 4.25, 8000).getChannelData(0);
		const on = Math.round(0.75 * 60 / 100 * 8000);
		expect(data.slice(0, on).every(value => value === 0)).toBe(true);
		expect(rms(data, on, on + 1000)).toBeGreaterThan(0.09);
		expect(data.slice(8400).every(value => value === 0)).toBe(true);
	});
	it("rejects invalid numeric inputs before allocating PCM", () => {
		for (const bpm of [NaN, Infinity, 0, 29, 241]) expect(() => renderDemo(score(), bpm, 0, 8000)).toThrow();
		for (const start of [NaN, Infinity, -1, 6, 7]) expect(() => renderDemo(score(), 100, start, 8000)).toThrow();
		for (const rate of [NaN, Infinity, 7999, 8000.5, 192001]) expect(() => renderDemo(score(), 100, 0, rate)).toThrow();
		for (const duration of [NaN, Infinity, 0, -1]) expect(() => renderDemo(score([], duration), 100, 0, 8000)).toThrow();
	});
	it("caps the selected span at three minutes, permitting a short remaining excerpt", () => {
		expect(() => renderDemo(score([], 300.01), 100, 0, 8000)).toThrow("三分鐘");
		expect(renderDemo(score([], 300), 100, 0, 8000).duration).toBeCloseTo(180.1, 4);
		expect(renderDemo(score([note(399, 1, 79)], 400), 100, 399, 8000).duration).toBeCloseTo(0.7, 4);
	});
});
