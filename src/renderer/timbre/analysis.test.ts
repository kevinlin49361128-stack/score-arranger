import { describe, expect, it } from "vitest";
import { analyze, pitchHz, summary, matchGain } from "./analysis";
const rate = 48000;
function sine(amplitude: number, frequency = 1000, seconds = 1) {
	return Float32Array.from(
		{ length: rate * seconds },
		(_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / rate),
	);
}
describe("逐弦音色分析（合成音訊，非真琴）", () => {
	it("已知振幅減半為 -6.0206 dB，原始資料未被改動", () => {
		const samples = sine(0.5),
			copy = samples.slice();
		const a = analyze(samples, rate, 0, 1, 1000),
			b = analyze(sine(0.25), rate, 0, 1, 1000);
		expect(a.rms).toBeCloseTo(0.5 / Math.sqrt(2), 6);
		expect(a.peak).toBeCloseTo(0.5, 6);
		expect(a.rmsDbfs! - b.rmsDbfs!).toBeCloseTo(6.0206, 4);
		expect(a.peakDbfs).toBeCloseTo(-6.0206, 4);
		expect(samples).toEqual(copy);
	});
	it("頻譜、重心及已知 2:1 泛音振幅", () => {
		const tone = sine(0.4);
		const harmonic = sine(0.2, 2000);
		tone.forEach((v, i) => {
			tone[i] = v + harmonic[i];
		});
		const m = analyze(tone, rate, 0, 1, 1000);
		expect(m.centroidHz).toBeCloseTo(1200, 0);
		expect(m.harmonics[0]).toBeCloseTo(0.8, 2);
		expect(m.harmonics[1]).toBeCloseTo(0.2, 2);
		const peak = m.spectrum.reduce((a, b) => (a.power > b.power ? a : b));
		expect(Math.abs(peak.hz - 1000)).toBeLessThan(rate / 8192);
	});
	it("靜音使用 null dBFS，JSON 不冒用有限分貝", () => {
		const m = analyze(sine(0), rate, 0, 1, 1000);
		expect(m.rmsDbfs).toBeNull();
		expect(m.centroidHz).toBe(0);
		expect(m.warnings.join()).toContain("靜音");
		expect(JSON.parse(JSON.stringify(m)).rmsDbfs).toBeNull();
	});
	it("整檔削波、短音及不穩定提示", () => {
		const tone = sine(0.3);
		tone[0] = 1;
		expect(analyze(tone, rate, 0.1, 0.8, 1000).warnings.join()).toContain(
			"削波",
		);
		expect(analyze(tone, rate, 0.1, 0.8, 1000).warnings.join()).toContain(
			"少於一秒",
		);
		tone.fill(0, rate / 2);
		expect(analyze(tone, rate, 0, 1, 1000).warnings.join()).toContain("不穩定");
	});
	it("不同長度仍保持相同長音數值", () => {
		for (const seconds of [0.1, 0.5, 1, 2])
			expect(
				analyze(sine(0.2, 1000, seconds), rate, 0, seconds, 1000).rms,
			).toBeCloseTo(0.2 / Math.sqrt(2), 5);
	});
	it("浮點邊界的一秒不誤報短音，實際較短區段仍提示", () => {
		const samples=sine(.2,1000,17);
		expect(analyze(samples,rate,15.4,16.4,1000).warnings.join()).not.toContain("少於一秒");
		expect(analyze(samples,rate,15.4,16.4-2/rate,1000).warnings.join()).toContain("少於一秒");
	});
	it("拒絕無效區段、非有限數值及音高", () => {
		for (const [start, end] of [
			[-1, 1],
			[0, 2],
			[0.8, 0.1],
			[0, 0.01],
			[NaN, 1],
		])
			expect(() => analyze(sine(0.2), rate, start, end, 1000)).toThrow();
		expect(() =>
			analyze(new Float32Array(48000).fill(NaN), rate, 0, 1, 1000),
		).toThrow();
		expect(() => pitchHz("oops")).toThrow();
		expect(pitchHz("A4")).toBe(440);
		expect(pitchHz("F#5")).toBeCloseTo(739.9888, 3);
	});
	it("中位數範圍及 RMS 匹配不額外削波", () => {
		expect(summary([4, 1, 2, 3])).toEqual({ median: 2.5, min: 1, max: 4 });
		expect(summary([3, 1, 2]).median).toBe(2);
		expect(matchGain(0.1, 0.2, 0.5)).toBe(0.5);
		expect(matchGain(0.9, 0.1, 1)).toBe(0.99);
		expect(matchGain(0, 0, 0)).toBe(1);
	});
});
