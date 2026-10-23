import { afterEach, expect, it, vi } from "vitest";
import { suggestBackground } from "./backgroundAnalysis";
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});
it("取消會終止自己的 Worker，遲到結果不污染重試", async () => {
	const workers: FakeWorker[] = [];
	class FakeWorker {
		onmessage: ((event: { data: unknown }) => void) | null = null;
		onerror: (() => void) | null = null;
		terminate = vi.fn();
		postMessage = vi.fn();
		constructor() {
			workers.push(this);
		}
	}
	vi.stubGlobal("Worker", FakeWorker);
	vi.stubGlobal("window", globalThis);
	const task = new AbortController(),
		first = suggestBackground(new Float32Array(16000), 16000, task.signal);
	const rejected = expect(first).rejects.toMatchObject({ name: "AbortError" });
	task.abort();
	await rejected;
	expect(workers[0].terminate).toHaveBeenCalledTimes(1);
	const retry = suggestBackground(new Float32Array(16000), 16000);
	workers[0].onmessage?.({ data: { result: { hz: 123 } } });
	const result = {
		start: 0,
		end: 1,
		hz: 440,
		clarity: 1,
		coverage: 1,
		spreadCents: 0,
	};
	workers[1].onmessage?.({ data: { result } });
	await expect(retry).resolves.toEqual(result);
	expect(workers[1].terminate).toHaveBeenCalledTimes(1);
});
