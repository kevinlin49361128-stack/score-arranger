import { safeTuning } from "../utils/tuning";
/** Local, uncalibrated recording-chain measurements. Never normalize source samples. */
export interface Metrics {
	rms: number;
	rmsDbfs: number | null;
	peak: number;
	peakDbfs: number | null;
	centroidHz: number;
	spectrum: { hz: number; power: number }[];
	harmonics: number[];
	warnings: string[];
	start: number;
	end: number;
}
export function dbfs(value: number): number | null {
	return value > 0 ? 20 * Math.log10(value) : null;
}
export function pitchHz(pitch: string, a4 = 440): number {
	const match = /^([A-G])(#|b)?([0-8])$/.exec(pitch.trim());
	if (!match) throw new Error("音高請填 C4、F#5 或 G5 等格式");
	const semitone = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[
		match[1] as "C"
	];
	return (
		safeTuning(a4) *
		2 **
			(((Number(match[3]) + 1) * 12 +
				semitone +
				(match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0) -
				69) /
				12)
	);
}
// Iterative radix-2 FFT, power averaged over Hann-windowed frames.
function powers(samples: Float32Array): Float64Array {
	const n = samples.length,
		real = Float64Array.from(
			samples,
			(v, i) => v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))),
		),
		imag = new Float64Array(n);
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) [real[i], real[j]] = [real[j], real[i]];
	}
	for (let size = 2; size <= n; size *= 2)
		for (let base = 0; base < n; base += size)
			for (let j = 0; j < size / 2; j++) {
				const angle = (-2 * Math.PI * j) / size,
					a = base + j,
					b = a + size / 2;
				const re = real[b] * Math.cos(angle) - imag[b] * Math.sin(angle),
					im = real[b] * Math.sin(angle) + imag[b] * Math.cos(angle);
				real[b] = real[a] - re;
				imag[b] = imag[a] - im;
				real[a] += re;
				imag[a] += im;
			}
	return Float64Array.from(
		real.slice(0, n / 2 + 1),
		(v, i) => (v * v + imag[i] * imag[i]) / (n * n),
	);
}
export function analyze(
	samples: Float32Array,
	rate: number,
	start: number,
	end: number,
	fundamental: number,
): Metrics {
	if (
		!Number.isFinite(rate) ||
		rate < 1000 ||
		!Number.isFinite(start) ||
		!Number.isFinite(end) ||
		start < 0 ||
		end > samples.length / rate ||
		end - start < 0.1 ||
		!Number.isFinite(fundamental) ||
		fundamental <= 0 ||
		fundamental >= rate / 2
	)
		throw new Error("請選擇有效的至少 0.1 秒長音區段與音高");
	if (samples.some((v) => !Number.isFinite(v)))
		throw new Error("音訊包含無效數值");
	const segment = samples.slice(
		Math.floor(start * rate),
		Math.floor(end * rate),
	);
	let sum = 0,
		peak = 0;
	for (const v of segment) {
		sum += v * v;
		peak = Math.max(peak, Math.abs(v));
	}
	const rms = Math.sqrt(sum / segment.length),
		warnings: string[] = [];
	if (samples.some((v) => Math.abs(v) >= 0.999))
		warnings.push("原始錄音接近或已削波，請降低錄音增益");
	if (rms < 0.0001) warnings.push("區段靜音或電平過低");
	if (end - start < 1 - 1 / rate) warnings.push("區段少於一秒，頻譜與泛音估計可能較不穩定");
	const levels: number[] = [];
	for (
		let i = 0;
		i + rate * 0.05 < segment.length;
		i += Math.floor(rate * 0.05)
	) {
		let energy = 0;
		for (let j = i; j < i + Math.floor(rate * 0.05); j++)
			energy += segment[j] ** 2;
		levels.push(Math.sqrt(energy / Math.floor(rate * 0.05)));
	}
	if (levels.length && Math.min(...levels) < Math.max(...levels) * 0.7)
		warnings.push("區段電平不穩定，請手動縮小至穩定長音");
	let size = 1;
	while (size * 2 <= Math.min(8192, segment.length)) size *= 2;
	const power = new Float64Array(size / 2 + 1);
	let frames = 0;
	for (let offset = 0; offset + size <= segment.length; offset += size / 2) {
		const frame = powers(segment.slice(offset, offset + size));
		frame.forEach((v, i) => {
			power[i] += v;
		});
		frames++;
	}
	const spectrum = Array.from(power, (v, i) => ({
		hz: (i * rate) / size,
		power: v / frames,
	}));
	const total = spectrum.reduce((s, b) => s + b.power, 0);
	const centroidHz = total
		? spectrum.reduce((s, b) => s + b.hz * b.power, 0) / total
		: 0;
	const harmonics = Array.from({ length: 12 }, (_, i) =>
		spectrum
			.filter(
				(b) =>
					Math.abs(b.hz - fundamental * (i + 1)) <=
					Math.max((rate / size) * 2, fundamental * 0.025),
			)
			.reduce((s, b) => s + b.power, 0),
	);
	const harmonicTotal = harmonics.reduce((a, b) => a + b, 0);
	return {
		rms,
		rmsDbfs: dbfs(rms),
		peak,
		peakDbfs: dbfs(peak),
		centroidHz,
		spectrum,
		harmonics: harmonics.map((v) => (harmonicTotal ? v / harmonicTotal : 0)),
		warnings,
		start,
		end,
	};
}
export function summary(values: number[]): {
	median: number;
	min: number;
	max: number;
} {
	if (!values.length) throw new Error("沒有測量");
	const sorted = [...values].sort((a, b) => a - b),
		mid = Math.floor(sorted.length / 2);
	return {
		median:
			sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
		min: sorted[0],
		max: sorted[sorted.length - 1],
	};
}
export function matchGain(a: number, b: number, peak: number): number {
	return a > 0 && b > 0 ? Math.min(a / b, peak > 0 ? 0.99 / peak : 1) : 1;
}
