import { PitchDetector } from "pitchy";
export interface SegmentSuggestion {
	start: number;
	end: number;
	hz: number;
	clarity: number;
	/** Fraction of pitch frames with clarity >= .9 and in the supported range. */
	coverage: number;
	/** 10th–90th percentile width, relative cents; not tuning accuracy. */
	spreadCents: number;
}
const quantile = (sorted: number[], fraction: number): number => {
	const position = (sorted.length - 1) * fraction;
	const lo = Math.floor(position),
		hi = Math.ceil(position);
	return sorted[lo] + (sorted[hi] - sorted[lo]) * (position - lo);
};
/** Conservative single-pitch candidates (default one second). Rejection preserves manual selection. */
export function suggestSegment(
	samples: Float32Array,
	rate: number,
	windowSeconds = 1,
): SegmentSuggestion {
	if (
		!Number.isFinite(rate) ||
		rate < 1000 ||
		!Number.isFinite(windowSeconds) || windowSeconds < 0.75 || windowSeconds > 1 ||
		samples.length < Math.ceil(rate * windowSeconds) ||
		samples.some((v) => !Number.isFinite(v))
	)
		throw Error(`請提供至少 ${windowSeconds} 秒的有效錄音`);
	const step = Math.floor(rate / 10),
		levels: number[] = [];
	for (let i = 0; i + step <= samples.length; i += step) {
		let sum = 0;
		for (let j = i; j < i + step; j++) sum += samples[j] ** 2;
		levels.push(Math.sqrt(sum / step));
	}
	const levelCount = Math.floor(windowSeconds * 10);
	const means = Array.from(
		{ length: Math.max(0, levels.length - levelCount + 1) },
		(_, i) => levels.slice(i, i + levelCount).reduce((a, b) => a + b) / levelCount,
	);
	// A relative gate on sustained level, not a calibrated noise floor.
	const floor = Math.max(
		0.0001,
		means.reduce((a, b) => Math.max(a, b), 0) * 0.2,
	);
	let size = 256;
	while (size < rate * 0.12 && size < 16384) size *= 2;
	if (size > samples.length)
		throw Error("找不到可靠的單音長音區段，請手動選區或重錄穩定長音");
	const detector = PitchDetector.forFloat32Array(size);
	// Cache overlapping frames once; all checks stay in the background Worker.
	const pitches: { hz: number; clarity: number }[] = [];
	for (let i = 0; i * step + size <= samples.length; i++) {
		if (levels[i] < floor * 0.5) {
			pitches.push({ hz: 0, clarity: 0 });
			continue;
		}
		const [hz, clarity] = detector.findPitch(
			samples.slice(i * step, i * step + size),
			rate,
		);
		pitches.push({ hz, clarity });
	}
	const frameCount = Math.floor((rate * windowSeconds - size) / step) + 1;
	let best: SegmentSuggestion | null = null,
		bestCost = Infinity;
	for (let i = 0; i < means.length; i++) {
		const mean = means[i];
		if (mean < floor || i + frameCount > pitches.length || frameCount < 3)
			continue;
		const frames = pitches.slice(i, i + frameCount);
		const valid = frames.filter(
			(p) => p.clarity >= 0.9 && p.hz >= 50 && p.hz <= 3000,
		);
		const coverage = valid.length / frames.length;
		if (coverage < 0.8) continue;
		const logs = valid.map((p) => 1200 * Math.log2(p.hz)).sort((a, b) => a - b);
		const center = quantile(logs, 0.5),
			spread = quantile(logs, 0.9) - quantile(logs, 0.1);
		// Moderate vibrato is allowed; semitone changes, glides and octave jumps are not.
		if (spread > 75 || logs.some((value) => Math.abs(value - center) > 70))
			continue;
		const variance =
			levels.slice(i, i + levelCount).reduce((sum, v) => sum + (v - mean) ** 2, 0) /
			(levelCount * mean * mean);
		if (variance > 0.25) continue;
		const cost = variance + spread / 750 + (1 - coverage);
		if (cost >= bestCost) continue;
		bestCost = cost;
		const start = (i * step) / rate;
		best = {
			start,
			end: start + windowSeconds,
			hz: 2 ** (center / 1200),
			clarity: valid.reduce((sum, p) => sum + p.clarity, 0) / valid.length,
			coverage,
			spreadCents: spread,
		};
	}
	if (!best)
		throw Error(
			"找不到可靠的單音長音區段：可能跨音、信心不足或電平不穩定。請手動選區或重錄，原選區未變更",
		);
	return best;
}
