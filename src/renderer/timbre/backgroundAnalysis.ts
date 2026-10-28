import type { Metrics } from "./analysis";
import type { SegmentSuggestion } from "./segment";
function run<T>(
	data: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<T> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new DOMException("已取消分析", "AbortError"));
			return;
		}
		const worker = new Worker(
			new URL("./analysis.worker.ts", import.meta.url),
			{ type: "module" },
		);
		let settled = false;
		const finish = () => {
			if (settled) return false;
			settled = true;
			clearTimeout(timeout);
			signal?.removeEventListener("abort", cancel);
			worker.terminate();
			return true;
		};
		const cancel = () => {
			if (finish()) reject(new DOMException("已取消分析", "AbortError"));
		};
		const timeout = window.setTimeout(() => {
			if (finish()) reject(Error("分析逾時，請縮短錄音後重試"));
		}, 120000);
		signal?.addEventListener("abort", cancel, { once: true });
		worker.onmessage = (e) => {
			if (!finish()) return;
			if (e.data.error) reject(Error(e.data.error));
			else resolve(e.data.result);
		};
		worker.onerror = (e) => {
			if (!finish()) return;
			reject(Error(e.message || "背景分析失敗"));
		};
		// Structured clone preserves the original buffer for raw playback and repeat analysis.
		try {
			worker.postMessage(data);
		} catch (error) {
			if (finish()) reject(error);
		}
	});
}
export const analyzeBackground = (
	samples: Float32Array,
	rate: number,
	start: number,
	end: number,
	fundamental: number,
	signal?: AbortSignal,
) =>
	run<Metrics>(
		{ samples, rate, start, end, fundamental, kind: "analyze" },
		signal,
	);
export const suggestBackground = (
	samples: Float32Array,
	rate: number,
	signal?: AbortSignal,
	windowSeconds = 1,
) => run<SegmentSuggestion>({ samples, rate, windowSeconds, kind: "suggest" }, signal);
