import { PitchDetector } from "pitchy";
export interface SegmentSuggestion {
	start: number;
	end: number;
	hz: number | null;
	clarity: number;
}
/** Prefer a sustained, audible one-second window; never silently alter a selection. */
export function suggestSegment(
	samples: Float32Array,
	rate: number,
): SegmentSuggestion {
	if (
		!Number.isFinite(rate) ||
		rate < 1000 ||
		samples.length < rate ||
		samples.some((v) => !Number.isFinite(v))
	)
		throw Error("請提供至少一秒的有效錄音");
	const step = Math.floor(rate / 10),
		levels: number[] = [];
	for (let i = 0; i + step <= samples.length; i += step) {
		let sum = 0;
		for (let j = i; j < i + step; j++) sum += samples[j] ** 2;
		levels.push(Math.sqrt(sum / step));
	}
	const means = Array.from(
		{ length: Math.max(0, levels.length - 9) },
		(_, i) => levels.slice(i, i + 10).reduce((a, b) => a + b) / 10,
	);
	// Compare sustained levels, so an isolated click cannot set the threshold.
	// This is relative to this recording, not a calibrated acoustic noise floor.
	const floor = Math.max(
		0.0001,
		means.reduce((a, b) => Math.max(a, b), 0) * 0.2,
	);
	let best = -1,
		cost = Infinity;
	for (let i = 0; i + 10 <= levels.length; i++) {
		const window = levels.slice(i, i + 10),
			mean = means[i];
		if (mean < floor) continue;
		const c =
			window.reduce((a, b) => a + (b - mean) ** 2, 0) / (10 * mean * mean);
		if (c < cost) {
			cost = c;
			best = i;
		}
	}
	if (best < 0) throw Error("找不到足夠電平的長音，請檢查錄音或手動選區");
	const start = (best * step) / rate,
		end = ((best + 10) * step) / rate;
	const size = Math.min(8192, Math.floor(rate)),
		frame = samples.slice(
			Math.floor(start * rate),
			Math.floor(start * rate) + size,
		);
	const [hz, clarity] = PitchDetector.forFloat32Array(frame.length).findPitch(
		frame,
		rate,
	);
	return {
		start,
		end,
		hz: clarity >= 0.9 && hz >= 50 && hz <= 3000 ? hz : null,
		clarity,
	};
}
