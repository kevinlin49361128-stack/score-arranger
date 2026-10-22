import type { Metrics } from "./analysis";
import type { SegmentSuggestion } from "./segment";
function run<T>(data: Record<string, unknown>): Promise<T> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(
			new URL("./analysis.worker.ts", import.meta.url),
			{ type: "module" },
		);
		const timeout = window.setTimeout(() => {
			worker.terminate();
			reject(Error("分析逾時，請縮短錄音後重試"));
		}, 120000);
		const finish = () => {
			clearTimeout(timeout);
			worker.terminate();
		};
		worker.onmessage = (e) => {
			finish();
			if (e.data.error) reject(Error(e.data.error));
			else resolve(e.data.result);
		};
		worker.onerror = (e) => {
			finish();
			reject(Error(e.message || "背景分析失敗"));
		};
		// Structured clone preserves the original buffer for raw playback and repeat analysis.
		worker.postMessage(data);
	});
}
export const analyzeBackground = (
	samples: Float32Array,
	rate: number,
	start: number,
	end: number,
	fundamental: number,
) => run<Metrics>({ samples, rate, start, end, fundamental, kind: "analyze" });
export const suggestBackground = (samples: Float32Array, rate: number) =>
	run<SegmentSuggestion>({ samples, rate, kind: "suggest" });
