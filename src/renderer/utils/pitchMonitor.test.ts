import { afterEach, expect, it, vi } from "vitest";
import { PitchMonitor } from "./pitchMonitor";
afterEach(() => vi.unstubAllGlobals());
it("無效擷取參數在要求麥克風前就拒絕", () => {
	const { getUserMedia } = environment();
	for (const options of [
		{ fftSize: 300 },
		{ pollHz: NaN },
		{ minClarity: NaN },
		{ minClarity: 2 },
	])
		expect(() => new PitchMonitor(options)).toThrow();
	expect(getUserMedia).not.toHaveBeenCalled();
});
function environment() {
	const tracks: { stop: ReturnType<typeof vi.fn> }[] = [],
		contexts: { close: ReturnType<typeof vi.fn>; finish: () => void }[] = [];
	const node = () => ({
		connect: vi.fn(function (this: unknown) {
			return this;
		}),
		disconnect: vi.fn(),
		gain: { value: 1 },
	});
	class Context {
		sampleRate = 48000;
		currentTime = 0;
		destination = node();
		state = "running";
		audioWorklet = { addModule: async () => {} };
		resume = async () => {};
		finish!: () => void;
		close = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					this.finish = () => {
						this.state = "closed";
						resolve();
					};
				}),
		);
		createGain = node;
		createMediaStreamSource = node;
		constructor() {
			contexts.push(this);
		}
	}
	class Capture {
		port = { onmessage: null, close: vi.fn() };
		connect = node().connect;
		disconnect = vi.fn();
	}
	const getUserMedia = vi.fn(async () => {
		const track = { stop: vi.fn() };
		tracks.push(track);
		return { getTracks: () => [track] };
	});
	vi.stubGlobal("AudioContext", Context);
	vi.stubGlobal("AudioWorkletNode", Capture);
	vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
	return { tracks, contexts, getUserMedia };
}
it("重複停止只關閉一次，舊關閉完成不能清掉新收音", async () => {
	const { tracks, contexts } = environment(),
		monitor = new PitchMonitor();
	await monitor.start();
	const stopping = monitor.stop();
	const duplicate = monitor.stop();
	expect(contexts[0].close).toHaveBeenCalledTimes(1);
	await monitor.start();
	expect(contexts).toHaveLength(2);
	contexts[0].finish();
	await Promise.all([stopping, duplicate]);
	expect(tracks[1].stop).not.toHaveBeenCalled();
	const final = monitor.stop();
	expect(tracks[1].stop).toHaveBeenCalledTimes(1);
	contexts[1].finish();
	await final;
});
it("取消的舊授權較晚抵達，不會停止新收音", async () => {
	const { tracks, contexts, getUserMedia } = environment();
	let allow!: (value: unknown) => void;
	const oldTrack = { stop: vi.fn() };
	getUserMedia.mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				allow = resolve;
			}) as never,
	);
	const monitor = new PitchMonitor(),
		old = monitor.start();
	const oldResult = old.catch((e) => e);
	await monitor.stop();
	await monitor.start();
	allow({ getTracks: () => [oldTrack] });
	await oldResult;
	expect(oldTrack.stop).toHaveBeenCalledTimes(1);
	expect(tracks[0].stop).not.toHaveBeenCalled();
	const final = monitor.stop();
	contexts[0].finish();
	await final;
});
