import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccompanimentAudio, readFrame, type AudioFrame } from "./audio";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function environment() {
	const parameter = () => ({ value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() });
	const node = () => ({
		connect: vi.fn((destination: unknown) => destination),
		disconnect: vi.fn(),
	});
	const gain = () => ({ ...node(), gain: parameter() });
	const oscillator = () => ({ ...node(), type: "sine", frequency: parameter(), start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null });
	const source = () => ({ ...node(), buffer: null, start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null });
	const contexts: Context[] = [];
	const captures: Capture[] = [];
	const tracks: { stop: ReturnType<typeof vi.fn>; onended: (() => void) | null }[] = [];
	class Context {
		state = "running";
		onstatechange: (() => void) | null = null;
		currentTime = 0;
		sampleRate = 48000;
		destination = node();
		gains: ReturnType<typeof gain>[] = [];
		oscillators: ReturnType<typeof oscillator>[] = [];
		sources: ReturnType<typeof source>[] = [];
		audioWorklet = { addModule: vi.fn(async () => {}) };
		resume = vi.fn(async () => { this.state = "running"; });
		close = vi.fn(async () => { this.state = "closed"; });
		decodeAudioData = vi.fn(async () => ({ duration: 2 }));
		constructor() { contexts.push(this); }
		createGain() {
			const result = gain();
			this.gains.push(result);
			return result;
		}
		createOscillator() {
			const result = oscillator();
			this.oscillators.push(result);
			return result;
		}
		createBufferSource() {
			const result = source();
			this.sources.push(result);
			return result;
		}
		createMediaStreamSource = node;
	}
	class Capture {
		port = { onmessage: null as ((event: { data: unknown }) => void) | null, close: vi.fn() };
		onprocessorerror: (() => void) | null = null;
		connect = node().connect;
		disconnect = vi.fn();
		constructor() { captures.push(this); }
	}
	const getUserMedia = vi.fn(async () => {
		const track = { stop: vi.fn(), onended: null as (() => void) | null };
		tracks.push(track);
		return { getTracks: () => [track] };
	});
	vi.stubGlobal("AudioContext", Context);
	vi.stubGlobal("AudioWorkletNode", Capture);
	vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
	return { contexts, captures, tracks, getUserMedia };
}

function makeBuffer(rate = 48000, duration = 3, data?: Float32Array): AudioBuffer {
	const channel = data ?? new Float32Array(Math.round(rate * duration));
	return { duration: channel.length / rate, sampleRate: rate, length: channel.length,
		numberOfChannels: 1, getChannelData: () => channel } as unknown as AudioBuffer;
}
const buffer = makeBuffer();
function frame(sequence = 0, firstSample = 0): AudioFrame {
	return {
		samples: new Float32Array(2048), sampleRate: 48000, sequence, firstSample,
		availableTime: (firstSample + 2048) / 48000,
		centerTime: (firstSample + 1024) / 48000, rms: 0, onset: false,
	};
}

describe("獨立伴奏音訊生命週期", () => {
	it("建構不開音訊／麥克風，並行 open 共用同一 context", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		expect(env.contexts).toHaveLength(0);
		await Promise.all([audio.open(), audio.open()]);
		expect(env.contexts).toHaveLength(1);
		expect(env.getUserMedia).not.toHaveBeenCalled();
		await audio.dispose();
	});

	it("同音高重疊各有 note-off，停止不遺留 handle", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		await audio.open();
		audio.schedule("a", [60], 0.1, 1, 80);
		audio.schedule("b", [60], 0.2, 2, 80);
		expect(audio.activeCount).toBe(2);
		audio.cancel("a");
		expect(audio.activeCount).toBe(1);
		expect(env.contexts[0].oscillators[0].disconnect).toHaveBeenCalled();
		expect(env.contexts[0].oscillators[1].disconnect).not.toHaveBeenCalled();
		env.contexts[0].oscillators[1].onended?.();
		expect(audio.activeCount).toBe(0);
		await audio.dispose();
	});

	it("同一排程冪等但不同 payload 必須先取消", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		await audio.open();
		audio.schedule("a", [60, 64], 0.1, 1, 80);
		audio.schedule("a", [60, 64], 0.1, 1, 80);
		expect(env.contexts[0].oscillators).toHaveLength(2);
		expect(() => audio.schedule("a", [62], 0.1, 1, 80)).toThrow("請先取消");
		await audio.dispose();
	});

	it("cancelAll 切斷舊 bus、保留靜音狀態且下一 epoch 可用", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		await audio.open();
		audio.setMuted(true);
		audio.schedule("a", [60], 10, 11, 80);
		const oldBus = env.contexts[0].gains[0];
		audio.cancelAll();
		expect(audio.activeCount).toBe(0);
		expect(oldBus.disconnect).toHaveBeenCalled();
		expect(env.contexts[0].gains.at(-1)?.gain.value).toBe(0);
		audio.setMuted(false);
		audio.schedule("a", [62], 0.1, 1, 80);
		expect(audio.activeCount).toBe(1);
		await audio.dispose();
	});

	it("音訊時鐘預排租約截止靜音，切換 mute 與續約保留截止點", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		await audio.open();
		const bus = env.contexts[0].gains[0];
		expect(bus.gain.value).toBe(0);
		audio.renewLease(0.2);
		expect(bus.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0.2);
		expect(bus.gain.setValueAtTime).toHaveBeenCalledWith(0.5, 0);
		audio.setMuted(true);
		expect(bus.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0.2);
		audio.setMuted(false);
		expect(bus.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0.2);
		env.contexts[0].currentTime = 0.1;
		audio.renewLease(0.3);
		expect(bus.gain.cancelScheduledValues).toHaveBeenLastCalledWith(0.1);
		expect(bus.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0.3);
		await audio.dispose();
	});

	it("租約逾期清除排程，不因主執行緒恢復而重新發聲", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		await audio.open();
		audio.renewLease(0.2);
		audio.schedule("long", [60], 0.1, 10, 80);
		env.contexts[0].currentTime = 0.3;
		expect(() => audio.renewLease(0.5)).toThrow("租約已逾時");
		expect(audio.activeCount).toBe(0);
		expect(env.contexts[0].gains.at(-1)?.gain.value).toBe(0);
		audio.setMuted(false);
		expect(env.contexts[0].gains.at(-1)?.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0.3);
		// Explicit restart can grant a new lease after the old ledger was cleared.
		audio.renewLease(0.5);
		expect(env.contexts[0].gains.at(-1)?.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 0.5);
		expect(() => audio.renewLease(20)).toThrow("無效");
		await audio.dispose();
	});

	it("已過期與非有限排程不追趕補奏", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		await audio.open();
		env.contexts[0].currentTime = 2;
		expect(() => audio.schedule("old", [60], 1, 3, 80)).toThrow("逾時");
		expect(() => audio.schedule("bad", [NaN], 3, 4, 80)).toThrow("無效");
		expect(() => audio.schedule("bad", [60], 3, Infinity, 80)).toThrow("無效");
		expect(audio.activeCount).toBe(0);
		await audio.dispose();
	});

	it("排程中途錯誤會清除已建立聲音", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		await audio.open();
		const context = env.contexts[0];
		vi.spyOn(context, "createOscillator").mockImplementationOnce(() => {
			const result = { connect: vi.fn(), disconnect: vi.fn(), type: "sine", frequency: { value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }, start: vi.fn(), stop: vi.fn(), onended: null };
			result.connect.mockImplementation(() => { throw Error("audio fault"); });
			return result;
		});
		expect(() => audio.schedule("a", [60], 0.1, 1, 80)).toThrow("audio fault");
		expect(audio.activeCount).toBe(0);
		await audio.dispose();
	});

	it("檔案串流只接來源，取消不誤報 EOF，offset 與 start 共用音訊時鐘", async () => {
		const env = environment(), audio = new AccompanimentAudio(), ended = vi.fn();
		await audio.startFile(buffer, vi.fn(), { startAt: 2, offsetSeconds: 1, audible: false, onEnded: ended });
		expect(env.contexts[0].sources[0].start).toHaveBeenCalledWith(2, 1);
		expect(env.getUserMedia).not.toHaveBeenCalled();
		audio.stopInput();
		expect(ended).not.toHaveBeenCalled();
		expect(env.contexts[0].sources[0].stop).toHaveBeenCalledTimes(1);
		expect(env.captures).toHaveLength(0); // File PCM is not recaptured through a worklet.
		await audio.startFile(makeBuffer(48000, 0.02), vi.fn(), { onEnded: ended });
		env.contexts[0].sources[1].onended?.();
		expect(ended).toHaveBeenCalledTimes(1);
		await audio.dispose();
	});

	it("檔案 PCM 只在音訊時鐘可用後交付，時間戳與 offset 對齊來源", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
		const env = environment(), audio = new AccompanimentAudio(), receive = vi.fn();
		const channel = Float32Array.from({ length: 48000 }, (_, i) => i / 48000);
		await audio.startFile(makeBuffer(48000, 1, channel), receive, { startAt: 0.1, offsetSeconds: 0.25 });
		env.contexts[0].currentTime = 0.1 + 2047 / 48000;
		await vi.advanceTimersByTimeAsync(5);
		expect(receive).not.toHaveBeenCalled();
		env.contexts[0].currentTime = 0.1 + 2048 / 48000;
		await vi.advanceTimersByTimeAsync(5);
		const value: AudioFrame = receive.mock.calls[0][0];
		expect(value.firstSample).toBe(4800);
		expect(value.samples[0]).toBeCloseTo(0.25);
		expect(value.samples.at(-1)).toBeCloseTo(0.25 + 2047 / 48000);
		expect(value.availableTime).toBeLessThanOrEqual(env.contexts[0].currentTime + 1e-9);
		expect(value.centerTime).toBeCloseTo(0.1 + 1024 / 48000);
		expect(env.captures).toHaveLength(0);
		expect(env.getUserMedia).not.toHaveBeenCalled();
		await audio.dispose();
	});

	it("不同 buffer rate 因果插值只讀已可用 source samples", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
		const env = environment(), audio = new AccompanimentAudio(), receive = vi.fn(), error = vi.fn();
		audio.onError = error;
		const start = 0.01, offset = 0.2, availableTime = (480 + 2048) / 48000;
		const lastSource = Math.floor((availableTime - start + offset) * 24000 + 1e-7);
		const channel = Float32Array.from({ length: 24000 }, (_, i) => i <= lastSource ? i / 100000 : NaN);
		await audio.startFile(makeBuffer(24000, 1, channel), receive, { startAt: start, offsetSeconds: offset });
		env.contexts[0].currentTime = availableTime;
		await vi.advanceTimersByTimeAsync(5);
		expect(receive).toHaveBeenCalledTimes(1);
		const value: AudioFrame = receive.mock.calls[0][0];
		expect(value.sampleRate).toBe(48000);
		expect(value.samples[0]).toBeCloseTo(4800 / 100000);
		expect(value.samples[1]).toBeCloseTo(4800.5 / 100000);
		expect(value.samples.every(Number.isFinite)).toBe(true);
		expect(error).not.toHaveBeenCalled();
		// The poisoned future is rejected only once its samples become available.
		env.contexts[0].currentTime += 0.02;
		await vi.advanceTimersByTimeAsync(5);
		expect(error).toHaveBeenCalledTimes(1);
		expect(receive).toHaveBeenCalledTimes(1);
		await audio.dispose();
	});

	it("檔案 EOF 排完所有已可用完整窗口，只通知一次", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
		const env = environment(), audio = new AccompanimentAudio(), receive = vi.fn(), ended = vi.fn();
		await audio.startFile(makeBuffer(48000, 0.1), receive, { startAt: 0.03, onEnded: ended });
		const onEnded = env.contexts[0].sources[0].onended;
		env.contexts[0].currentTime = 0.13;
		onEnded?.();
		expect(receive.mock.calls.map(([value]) => value.sequence)).toEqual([0, 1, 2]);
		expect(ended).toHaveBeenCalledTimes(1);
		onEnded?.();
		await vi.advanceTimersByTimeAsync(50);
		expect(ended).toHaveBeenCalledTimes(1);
		expect(receive).toHaveBeenCalledTimes(3);
		await audio.dispose();
	});

	it("檔案批次 callback 取消即停止，不交付批次剩餘窗口", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
		const env = environment(), audio = new AccompanimentAudio(), ended = vi.fn();
		const receive = vi.fn(() => audio.stopInput());
		await audio.startFile(buffer, receive, { startAt: 0.03, onEnded: ended });
		env.contexts[0].currentTime = 0.12;
		await vi.advanceTimersByTimeAsync(5);
		expect(receive).toHaveBeenCalledTimes(1);
		env.contexts[0].currentTime = 4;
		await vi.advanceTimersByTimeAsync(50);
		expect(receive).toHaveBeenCalledTimes(1);
		expect(ended).not.toHaveBeenCalled();
		await audio.dispose();
	});

	it("檔案真正落後超過 150 ms 不補奏，取消與 retry 不遺留 timer", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
		const env = environment(), audio = new AccompanimentAudio(), receive = vi.fn(), error = vi.fn();
		audio.onError = error;
		await audio.startFile(buffer, receive, { startAt: 0.03 });
		env.contexts[0].currentTime = 0.3;
		await vi.advanceTimersByTimeAsync(5);
		expect(error).toHaveBeenCalledTimes(1);
		expect(String(error.mock.calls[0][0])).toContain("處理逾時");
		expect(receive).not.toHaveBeenCalled();
		await audio.startFile(buffer, receive, { startAt: 1 });
		audio.stopInput();
		env.contexts[0].currentTime = 2;
		await vi.advanceTimersByTimeAsync(50);
		expect(error).toHaveBeenCalledTimes(1);
		expect(receive).not.toHaveBeenCalled();
		await audio.dispose();
	});

	it("合法 render quantum 提早送達會保序等待，不丟包也不提前交付", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
		const env = environment(), audio = new AccompanimentAudio(), receive = vi.fn(), error = vi.fn();
		audio.onError = error;
		await audio.startMic(receive);
		const context = env.contexts[0], callback = env.captures[0].port.onmessage;
		context.currentTime = frame().availableTime - 0.004;
		callback?.({ data: frame() }); // A legal window 4ms ahead of main-thread clock.
		await vi.advanceTimersByTimeAsync(2);
		expect(receive).not.toHaveBeenCalled();
		context.currentTime = frame().availableTime;
		await vi.advanceTimersByTimeAsync(2);
		expect(receive).toHaveBeenCalledTimes(1);
		callback?.({ data: frame(1, 960) });
		callback?.({ data: frame(2, 1920) });
		expect(receive).toHaveBeenCalledTimes(1);
		context.currentTime = frame(2, 1920).availableTime;
		await vi.advanceTimersByTimeAsync(2);
		expect(receive.mock.calls.map(([value]) => value.sequence)).toEqual([0, 1, 2]);
		expect(error).not.toHaveBeenCalled();
		await audio.dispose();
	});

	it("異常未來與時鐘不前進明確 fault，不靜默丟包", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
		const env = environment(), audio = new AccompanimentAudio(), receive = vi.fn(), error = vi.fn();
		audio.onError = error;
		await audio.startMic(receive);
		env.captures[0].port.onmessage?.({ data: frame(0, 48000) });
		expect(error).toHaveBeenCalledTimes(1);
		expect(env.tracks[0].stop).toHaveBeenCalled();
		await audio.startMic(receive);
		env.contexts[0].currentTime = 0.04;
		env.captures[1].port.onmessage?.({ data: frame() });
		await vi.advanceTimersByTimeAsync(102);
		expect(error).toHaveBeenCalledTimes(2);
		expect(String(error.mock.calls[1][0])).toContain("等待逾時");
		expect(receive).not.toHaveBeenCalled();
		await audio.dispose();
	});

	it("重複、缺號與非有限 frame 都終止目前輸入，舊 callback 不影響重試", async () => {
		const env = environment(), audio = new AccompanimentAudio(), receive = vi.fn(), error = vi.fn();
		audio.onError = error;
		await audio.startMic(receive);
		env.contexts[0].currentTime = 1;
		const old = env.captures[0].port.onmessage;
		old?.({ data: frame() });
		old?.({ data: frame() });
		expect(error).toHaveBeenCalledTimes(1);
		expect(receive).toHaveBeenCalledTimes(1);
		await audio.startMic(receive);
		old?.({ data: frame(1, 960) });
		expect(error).toHaveBeenCalledTimes(1);
		env.captures[1].port.onmessage?.({ data: frame() });
		env.captures[1].port.onmessage?.({ data: frame(2, 1920) });
		expect(error).toHaveBeenCalledTimes(2);
		await audio.startMic(receive);
		env.captures[2].port.onmessage?.({ data: { ...frame(), rms: NaN } });
		expect(error).toHaveBeenCalledTimes(3);
		expect(receive).toHaveBeenCalledTimes(2);
		await audio.dispose();
	});

	it("等待音訊時鐘期間取消會移除排隊 callback", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
		const env = environment(), audio = new AccompanimentAudio(), receive = vi.fn(), error = vi.fn();
		audio.onError = error;
		await audio.startMic(receive);
		env.captures[0].port.onmessage?.({ data: frame() });
		audio.stopInput();
		env.contexts[0].currentTime = 1;
		await vi.advanceTimersByTimeAsync(102);
		expect(receive).not.toHaveBeenCalled();
		expect(error).not.toHaveBeenCalled();
		await audio.dispose();
	});

	it("晚到麥克風授權自行關閉，不影響後來的檔案輸入", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		await audio.open();
		let allow!: (value: unknown) => void;
		let permissionRequested!: () => void;
		const requested = new Promise<void>((resolve) => { permissionRequested = resolve; });
		const oldTrack = { stop: vi.fn() };
		env.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => {
			allow = resolve;
			permissionRequested();
		}) as never);
		const pending = audio.startMic(vi.fn());
		const rejected = pending.catch((error) => error);
		await requested;
		await audio.startFile(buffer, vi.fn());
		allow({ getTracks: () => [oldTrack] });
		expect(String(await rejected)).toContain("已取消");
		expect(oldTrack.stop).toHaveBeenCalledTimes(1);
		expect(env.contexts[0].sources[0].stop).not.toHaveBeenCalled();
		await audio.dispose();
	});

	it.each([
		["NotAllowedError", "麥克風存取被拒絕"],
		["NotFoundError", "找不到麥克風"],
		["NotReadableError", "無法讀取麥克風"],
	])("麥克風 %s 顯示繁中並保留原始原因，不自動重試", async (name, message) => {
		const env = environment(), audio = new AccompanimentAudio();
		const reason = new DOMException("native device error", name);
		env.getUserMedia.mockRejectedValueOnce(reason);
		const error = await audio.startMic(vi.fn()).catch((value: Error) => value);
		expect(String(error)).toContain(message);
		expect(error instanceof Error && error.cause).toBe(reason);
		expect(env.getUserMedia).toHaveBeenCalledTimes(1);
		await audio.dispose();
	});

	it("麥克風斷線與 worklet 錯誤清空伴奏並通知 UI", async () => {
		const env = environment(), audio = new AccompanimentAudio(), error = vi.fn();
		audio.onError = error;
		await audio.startMic(vi.fn());
		audio.schedule("a", [60], 1, 2, 80);
		env.tracks[0].onended?.();
		expect(audio.activeCount).toBe(0);
		expect(error).toHaveBeenCalledTimes(1);
		await audio.startMic(vi.fn());
		audio.schedule("b", [62], 1, 2, 80);
		env.captures[1].onprocessorerror?.();
		expect(audio.activeCount).toBe(0);
		expect(error).toHaveBeenCalledTimes(2);
		await audio.dispose();
	});

	it("重複 dispose 不重複 close，重新 open 取得新 context", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		await audio.startMic(vi.fn());
		await Promise.all([audio.dispose(), audio.dispose()]);
		expect(env.contexts[0].close).toHaveBeenCalledTimes(1);
		expect(env.tracks[0].stop).toHaveBeenCalledTimes(1);
		await audio.open();
		expect(env.contexts).toHaveLength(2);
		await audio.dispose();
	});

	it("音訊時鐘凍結即停止，不等待 currentTime watchdog，resume 不自動恢復", async () => {
		const env = environment(), audio = new AccompanimentAudio(), error = vi.fn();
		audio.onError = error;
		await audio.startFile(buffer, vi.fn());
		audio.schedule("a", [60], 1, 2, 80);
		const context = env.contexts[0], callback = context.onstatechange;
		context.state = "suspended";
		callback?.();
		expect(audio.activeCount).toBe(0);
		expect(error).toHaveBeenCalledTimes(1);
		expect(context.sources[0].stop).toHaveBeenCalledTimes(1);
		expect(context.currentTime).toBe(0);
		context.state = "running";
		context.onstatechange?.();
		expect(context.sources).toHaveLength(1);
		await audio.open();
		audio.schedule("b", [62], 1, 2, 80);
		context.state = "suspended";
		context.onstatechange?.();
		expect(audio.activeCount).toBe(0);
		expect(error).toHaveBeenCalledTimes(2);
		await audio.dispose();
		expect(error).toHaveBeenCalledTimes(2);
		callback?.();
		expect(error).toHaveBeenCalledTimes(2);
	});

	it("無效檔案大小不建立 context，解碼拒絕維持可重試", async () => {
		const env = environment(), audio = new AccompanimentAudio();
		await expect(audio.decodeFile({ size: 0 } as File)).rejects.toThrow();
		expect(env.contexts).toHaveLength(0);
		await audio.open();
		env.contexts[0].decodeAudioData.mockRejectedValueOnce(Error("decode failed"));
		const file = { size: 12, arrayBuffer: async () => new ArrayBuffer(12) } as File;
		await expect(audio.decodeFile(file)).rejects.toThrow("無法解碼錄音檔");
		expect((await audio.decodeFile(file)).duration).toBe(2);
		await audio.dispose();
	});
});

describe("因果 sample index 契約", () => {
	it("frame timestamps 必須由同一整數 sample index 推導", () => {
		expect(readFrame(frame(), 48000)?.centerTime).toBeCloseTo(1024 / 48000);
		expect(readFrame({ ...frame(), centerTime: 1 }, 48000)).toBeNull();
		expect(readFrame({ ...frame(), sampleRate: 44100 }, 48000)).toBeNull();
		expect(readFrame({ ...frame(), firstSample: 0.5 }, 48000)).toBeNull();
		expect(readFrame({ ...frame(), discontinuity: "true" }, 48000)).toBeNull();
		expect(readFrame({ ...frame(), discontinuity: true }, 48000)?.discontinuity).toBe(true);
		const invalid = frame(); invalid.samples[0] = Infinity;
		expect(readFrame(invalid, 48000)).toBeNull();
	});

	it("worklet 完整窗口後才送資料，中心/可用時刻區分且沒有未來樣本", () => {
		const messages: AudioFrame[] = [];
		let Processor!: new () => { process(inputs: Float32Array[][]): boolean };
		const globals = {
			Float32Array, sampleRate: 48000, currentFrame: 0,
			AudioWorkletProcessor: class { port = { postMessage: (data: AudioFrame) => messages.push(data) }; },
			registerProcessor: (_name: string, processor: typeof Processor) => { Processor = processor; },
		};
		runInNewContext(readFileSync(new URL("./capture.worklet.js", import.meta.url), "utf8"), globals);
		const capture = new Processor();
		capture.process([]); // Idle before the first input is not a source gap.
		for (let block = 0; block < 24; block++) {
			globals.currentFrame = block * 128;
			capture.process([[new Float32Array(128).fill(block / 100)]]);
			if (block < 15) expect(messages).toHaveLength(0);
		}
		expect(messages).toHaveLength(2);
		expect(messages[0].firstSample).toBe(0);
		expect(messages[1].firstSample).toBe(960);
		expect(messages[0].samples.at(-1)).toBeCloseTo(0.15);
		expect(messages[0].discontinuity).toBe(false);
		expect(messages[1].discontinuity).toBe(false);
		expect(messages[0].availableTime - messages[0].centerTime).toBeCloseTo(1024 / 48000);
		expect(readFrame(messages[0], 48000)).not.toBeNull();
		// Missing input invalidates the overlap ring instead of compressing time.
		globals.currentFrame = 24 * 128; capture.process([]);
		for (let block = 25; block < 40; block++) {
			globals.currentFrame = block * 128;
			capture.process([[new Float32Array(128).fill(1)]]);
		}
		expect(messages).toHaveLength(2);
		globals.currentFrame = 40 * 128; capture.process([[new Float32Array(128).fill(1)]]);
		expect(messages).toHaveLength(3);
		expect(messages[2].firstSample).toBe(25 * 128);
		expect(messages[2].samples.every((value) => value === 1)).toBe(true);
		expect(messages[2].discontinuity).toBe(true);
		expect(messages[2].sourceGap).toEqual({ kind: "missing_input", expectedSample: 24 * 128, actualSample: 24 * 128, inputLength: 0 });
		for (let block = 41; block < 49; block++) {
			globals.currentFrame = block * 128;
			capture.process([[new Float32Array(128).fill(1)]]);
		}
		expect(messages[3].discontinuity).toBe(false);
	});

	it("worklet currentFrame 重複 quantum 保留診斷並要求 hold，不假設 PCM 可接續", () => {
		const messages: AudioFrame[] = [];
		let Processor!: new () => { process(inputs: Float32Array[][]): boolean };
		const globals = {
			Float32Array, sampleRate: 48000, currentFrame: 0,
			AudioWorkletProcessor: class { port = { postMessage: (data: AudioFrame) => messages.push(data) }; },
			registerProcessor: (_name: string, processor: typeof Processor) => { Processor = processor; },
		};
		runInNewContext(readFileSync(new URL("./capture.worklet.js", import.meta.url), "utf8"), globals);
		const capture = new Processor();
		for (let block = 0; block <= 16; block++) {
			globals.currentFrame = block * 128;
			capture.process([[new Float32Array(128).fill(0.1)]]);
		}
		// The same quantum is reported twice, matching the observed counter direction.
		capture.process([[new Float32Array(128).fill(0.1)]]);
		for (let block = 17; block <= 31; block++) {
			globals.currentFrame = block * 128;
			capture.process([[new Float32Array(128).fill(0.1)]]);
		}
		expect(messages).toHaveLength(2);
		expect(messages[1].discontinuity).toBe(true);
		expect(messages[1].sourceGap).toEqual({ kind: "clock_jump", expectedSample: 17 * 128, actualSample: 16 * 128, inputLength: 128 });
	});
});

it('stereo probe preserves opposite phase and has no access to future samples; default stays left-only',async()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
 const env=environment(),audio=new AccompanimentAudio(),receive=vi.fn();
 const lastSource=Math.floor(2048/48000*44100),left=Float32Array.from({length:44100},(_,i)=>i<=lastSource?.1:NaN),right=left.map(v=>-v);
 const stereo={duration:1,sampleRate:44100,length:44100,numberOfChannels:2,getChannelData:(i:number)=>i===0?left:right} as unknown as AudioBuffer;
 await audio.startFile(stereo,receive,{startAt:0,stereoEvidence:true});env.contexts[0].currentTime=2048/48000;await vi.advanceTimersByTimeAsync(5);
 const frame:AudioFrame=receive.mock.calls[0][0];expect(frame.samples[100]).toBeCloseTo(.1);expect(frame.secondarySamples?.[100]).toBeCloseTo(-.1);expect(frame.secondarySamples?.every(Number.isFinite)).toBe(true);expect(env.getUserMedia).not.toHaveBeenCalled();await audio.dispose();
 const regular=new AccompanimentAudio(),received=vi.fn();await regular.startFile(stereo,received,{startAt:0});env.contexts[1].currentTime=2048/48000;await vi.advanceTimersByTimeAsync(5);expect(received.mock.calls[0][0].secondarySamples).toBeUndefined();await regular.dispose();
});

it('fp envelope changes gain without a second oscillator attack or time shift',async()=>{const env=environment(),audio=new AccompanimentAudio();await audio.open();audio.schedule('fp',[69],1,2,96,54);const c=env.contexts[0],g=c.gains.at(-1)!.gain;expect(c.oscillators).toHaveLength(1);expect(c.oscillators[0].start).toHaveBeenCalledWith(1);expect(c.oscillators[0].stop).toHaveBeenCalledWith(2.005);expect(g.linearRampToValueAtTime).toHaveBeenCalledWith(.14*54/127,1.06);audio.schedule('fp',[69],1,2,96,54);expect(c.oscillators).toHaveLength(1);audio.cancel('fp');expect(g.cancelScheduledValues).toHaveBeenCalled();audio.dispose();});

it('bounds fp decay inside very short notes and rejects nonfinite sustain',async()=>{const env=environment(),audio=new AccompanimentAudio();await audio.open();expect(()=>audio.schedule('bad',[69],1,2,96,NaN)).toThrow();audio.schedule('tiny',[69],1,1.002,96,54);const g=env.contexts[0].gains.at(-1)!.gain;expect(g.linearRampToValueAtTime).toHaveBeenCalledWith(.14*54/127,1.001);expect(()=>audio.schedule('tiny',[69],1,1.002,96,55)).toThrow(/先取消/);await audio.dispose();});
