import { expect, it } from "vitest";
import { suggestSegment } from "./segment";
it("排除靜音並找出合成 A4 穩定長音，保留原資料", () => {
	const rate = 16000,
		samples = new Float32Array(rate * 3);
	for (let i = rate; i < samples.length; i++)
		samples[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate);
	const copy = samples.slice(),
		result = suggestSegment(samples, rate);
	expect(result.start).toBeGreaterThanOrEqual(1);
	expect(result.end - result.start).toBeCloseTo(1);
	expect(result.hz).toBeCloseTo(440, 0);
	expect(samples).toEqual(copy);
});
const tone = (
	duration: number,
	frequency: (t: number) => number,
	amplitude: (t: number) => number = () => 0.3,
	rate = 16000,
) => {
	let phase = 0;
	return Float32Array.from({ length: Math.round(duration * rate) }, (_, i) => {
		phase += (2 * Math.PI * frequency(i / rate)) / rate;
		return amplitude(i / rate) * Math.sin(phase);
	});
};
it("拒絕相同電平的跨音、八度跳躍與滑音", () => {
	for (const frequency of [
		(t: number) => (Math.floor(t / 0.25) % 2 ? 440 : 493.88),
		(t: number) => (Math.floor(t / 0.25) % 2 ? 440 : 466.16),
		(t: number) => (Math.floor(t / 0.25) % 2 ? 440 : 880),
		(t: number) => 440 * 2 ** (t / 3),
	])
		expect(() => suggestSegment(tone(2, frequency), 16000)).toThrow(/單音長音/);
});
it("拒絕寬頻雜訊，不能用少數可靠frame掩飾信心不足", () => {
	let seed = 123;
	const noise = Float32Array.from({ length: 32000 }, () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
		return (seed / 2147483648) * 0.3;
	});
	expect(() => suggestSegment(noise, 16000)).toThrow(/單音長音/);
	const sparse = tone(
		2,
		() => 440,
		(t) => (t % 1 < 0.3 ? 0.3 : 0),
	);
	expect(() => suggestSegment(sparse, 16000)).toThrow(/單音長音/);
});
it("容許適度揉弦與振幅變化，回報覆蓋與相對音高寬度", () => {
	const result = suggestSegment(
		tone(
			2,
			(t) => 440 * 2 ** ((25 * Math.sin(2 * Math.PI * 5 * t)) / 1200),
			(t) => 0.25 + 0.03 * Math.sin(2 * Math.PI * t),
		),
		16000,
	);
	expect(result.hz).toBeCloseTo(440, -1);
	expect(result.coverage).toBeGreaterThanOrEqual(0.8);
	expect(result.spreadCents).toBeLessThanOrEqual(75);
});
it("恰好一秒與不同取樣率的穩定音均可選，結果不越界", () => {
	for (const rate of [8000, 16000, 44100, 48000, 96000]) {
		const result = suggestSegment(
			tone(
				1,
				() => 220,
				() => 0.2,
				rate,
			),
			rate,
		);
		expect(result.start).toBe(0);
		expect(result.end).toBe(1);
		expect(result.hz).toBeCloseTo(220, 0);
	}
});
it("不替靜音、太短或無效檔案製造穩定區段", () => {
	for (const a of [
		new Float32Array(16000),
		new Float32Array(100),
		Float32Array.of(NaN),
	])
		expect(() => suggestSegment(a, 16000)).toThrow();
});
it("不因背景低電平更平穩就略過較響的長音", () => {
	const rate = 16000,
		samples = new Float32Array(rate * 4);
	for (let i = 0; i < samples.length; i++) {
		const t = i / rate;
		samples[i] =
			t < 2
				? 0.001 * Math.sin(2 * Math.PI * 100 * t)
				: (0.25 + 0.03 * Math.sin(2 * Math.PI * 0.8 * t)) *
					Math.sin(2 * Math.PI * 440 * t);
	}
	const result = suggestSegment(samples, rate);
	expect(result.start).toBeGreaterThanOrEqual(2);
	expect(result.hz).toBeCloseTo(440, 0);
});

it("短錄音可明確選用 0.8 秒分析窗，四條空弦均不越界", () => {
 for (const hz of [195.997718, 293.664768, 440, 659.255114]) {
  const samples = tone(0.96, () => hz, () => 0.2, 48000);
  expect(() => suggestSegment(samples, 48000)).toThrow();
  const result = suggestSegment(samples, 48000, 0.8);
  expect(result.end - result.start).toBeCloseTo(0.8);
  expect(result.end).toBeLessThanOrEqual(samples.length / 48000);
  expect(Math.abs(1200 * Math.log2(result.hz / hz))).toBeLessThan(5);
 }
});
it("短分析窗仍拒絕靜音、跨音及無效視窗", () => {
 expect(() => suggestSegment(new Float32Array(48000), 48000, 0.8)).toThrow();
 expect(() => suggestSegment(tone(0.96, t => t < 0.45 ? 440 : 659), 16000, 0.8)).toThrow();
 for (const window of [0, 0.5, 2, NaN]) expect(() => suggestSegment(tone(1, () => 440), 16000, window)).toThrow();
});
