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
