import { setTuningHz } from "../stores/playbackPrefsStore";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TimbreMicrophone, type TimbreLiveSample } from "./liveMicrophone";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

class Node {
	connections: unknown[] = [];
	gain = { value: 1 };
	connect = vi.fn((target: unknown) => { this.connections.push(target); return target; });
	disconnect = vi.fn();
}
class Track extends EventTarget {
	label = "測試輸入";
	readyState = "live";
	stop = vi.fn(() => { this.readyState = "ended"; });
	getSettings = () => ({ sampleRate: 48000, channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false, deviceId: "不得保存", groupId: "不得保存" });
}
function media() {
	const track = new Track();
	return { track, stream: { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream };
}
function environment() {
	const contexts: Context[] = [], captures: Capture[] = [], recordings: Recorder[] = [], streams: ReturnType<typeof media>[] = [];
	const moduleLoad = vi.fn(async () => {}), resume = vi.fn(async () => {});
	class Context {
		sampleRate = 48000;
		currentTime = 0;
		state = "running";
		onstatechange: (() => void) | null = null;
		destination = new Node();
		nodes: Node[] = [];
		audioWorklet = { addModule: moduleLoad };
		resume = resume;
		close = vi.fn(async () => { this.state = "closed"; });
		createGain = () => { const node = new Node(); this.nodes.push(node); return node; };
		createMediaStreamSource = () => { const node = new Node(); this.nodes.push(node); return node; };
		constructor() { contexts.push(this); }
	}
	class Capture extends Node {
		port = { onmessage: null as ((event: { data: unknown }) => void) | null, close: vi.fn() };
		onprocessorerror: (() => void) | null = null;
		constructor(readonly context: Context, readonly name: string, readonly options: unknown) { super(); captures.push(this); }
		send(frame: Float32Array, time = 0.1) { this.port.onmessage?.({ data: { frame, time } }); }
	}
	class Recorder {
		static isTypeSupported = (type: string) => type.startsWith("audio/webm");
		mimeType = "audio/webm;codecs=opus";
		state = "inactive";
		ondataavailable: ((event: { data: Blob }) => void) | null = null;
		onstop: (() => void) | null = null;
		onerror: (() => void) | null = null;
		start = vi.fn(() => { this.state = "recording"; });
		stop = vi.fn(() => { this.state = "inactive"; });
		finish(blob = new Blob(["原始錄音"], { type: this.mimeType })) {
			this.state = "inactive";
			this.ondataavailable?.({ data: blob });
			this.onstop?.();
		}
		constructor(readonly stream: MediaStream) { recordings.push(this); }
	}
	const getUserMedia = vi.fn(async () => { const input = media(); streams.push(input); return input.stream; });
	vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
	vi.stubGlobal("AudioContext", Context);
	vi.stubGlobal("AudioWorkletNode", Capture);
	vi.stubGlobal("MediaRecorder", Recorder);
	vi.stubGlobal("window", new EventTarget());
	return { contexts, captures, recordings, streams, getUserMedia, moduleLoad, resume, Recorder };
}
function sine(amplitude = 0.25, hz = 740) {
	return Float32Array.from({ length: 4096 }, (_, i) => amplitude * Math.sin(2 * Math.PI * hz * i / 48000));
}
async function flush() { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }

describe("explicit microphone monitoring", () => {
	it("does nothing on construction and shares concurrent enable requests, without recording or audible output", async () => {
		const env = environment(), mic = new TimbreMicrophone();
		expect(env.getUserMedia).not.toHaveBeenCalled();
		expect(env.contexts).toHaveLength(0);
		const first = mic.enable(), second = mic.enable();
		expect(first).toBe(second);
		await first;
		expect(env.getUserMedia).toHaveBeenCalledTimes(1);
		expect(env.getUserMedia).toHaveBeenCalledWith({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
		expect(mic.state.status).toBe("live");
		expect(mic.state.capture?.deviceLabel).toBe("測試輸入");
		expect(mic.state.capture).not.toHaveProperty("deviceId");
		expect(mic.state.capture).not.toHaveProperty("groupId");
		expect(env.captures[0].options).toEqual({ processorOptions: { fftSize: 4096, pollHz: 15 } });
		expect(env.contexts[0].nodes[0].gain.value).toBe(0);
		expect(env.recordings).toHaveLength(0);
		await mic.disable();
		expect(env.contexts[0].close).toHaveBeenCalledTimes(1);
		expect(env.streams[0].track.stop).toHaveBeenCalledTimes(1);
		expect(env.captures[0].port.close).toHaveBeenCalledTimes(1);
		for (const node of env.contexts[0].nodes) expect(node.disconnect).toHaveBeenCalledTimes(1);
		await mic.disable();
		expect(env.contexts[0].close).toHaveBeenCalledTimes(1);
	});

	it("measures known amplitude/frequency and a 6.02 dB change without normalization; silence resets pitch and clipping warns", async () => {
		const env = environment(), samples: TimbreLiveSample[] = [], mic = new TimbreMicrophone({ onSample: (sample) => samples.push(sample) });
		await mic.enable();
		env.captures[0].send(sine());
		env.captures[0].send(sine(0.5));
		expect(samples[0].hz).toBeCloseTo(740, 0);
		expect(samples[0].clarity).toBeGreaterThan(0.99);
		expect(samples[0].midi).toBe(78);
		expect(samples[0].rms).toBeCloseTo(0.25 / Math.sqrt(2), 2);
		expect(samples[0].peakDbfs).toBeCloseTo(20 * Math.log10(0.25), 3);
		expect(samples[1].rmsDbfs! - samples[0].rmsDbfs!).toBeCloseTo(20 * Math.log10(2), 5);
		expect(samples[0].recordingSeconds).toBe(0);
		env.captures[0].send(new Float32Array(4096));
		expect(samples[2]).toMatchObject({ hz: null, midi: null, cents: null, clarity: 0, rmsDbfs: null, peakDbfs: null, silent: true, clipped: false });
		env.captures[0].send(sine(1));
		expect(samples[3].clipped).toBe(true);
		await mic.disable();
	});

	it("cancels pending permission and stops the late stream without tearing down the newer session", async () => {
		const env = environment(), late = media();
		let allow!: (stream: MediaStream) => void;
		env.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { allow = resolve; }));
		const mic = new TimbreMicrophone(), first = mic.enable().catch((error) => error);
		await mic.disable();
		await mic.enable();
		allow(late.stream);
		expect(await first).toMatchObject({ name: "AbortError" });
		expect(late.track.stop).toHaveBeenCalledTimes(1);
		expect(env.streams[0].track.stop).not.toHaveBeenCalled();
		expect(mic.state.status).toBe("live");
		await mic.disable();
	});

	it("cancels worklet initialization and a stale completion cannot emit or close the new session", async () => {
		const env = environment();
		let finish!: () => void;
		env.moduleLoad.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
		const mic = new TimbreMicrophone(), pending = mic.enable().catch((error) => error);
		await flush();
		await mic.disable();
		await mic.enable();
		finish();
		expect(await pending).toMatchObject({ name: "AbortError" });
		expect(env.contexts[0].close).toHaveBeenCalledTimes(1);
		expect(env.contexts[1].close).not.toHaveBeenCalled();
		expect(env.captures).toHaveLength(1);
		await mic.disable();
	});

	it.each(["NotAllowedError", "NotFoundError", "NotReadableError"])("localizes %s without retry and permits explicit retry", async (name) => {
		const env = environment(), cause = new DOMException("English failure", name), mic = new TimbreMicrophone();
		env.getUserMedia.mockRejectedValueOnce(cause);
		const error = await mic.enable().catch((value) => value);
		expect(error.message).not.toContain("English");
		expect(error.cause).toBe(cause);
		expect(env.getUserMedia).toHaveBeenCalledTimes(1);
		expect(mic.state.status).toBe("off");
		await mic.enable();
		expect(mic.state.status).toBe("live");
		await mic.disable();
	});

	it.each(["track", "context", "processor", "invalid", "missing", "pagehide"])("cleans up on %s and never delivers stale samples", async (reason) => {
		const env = environment(), onError = vi.fn(), onSample = vi.fn(), mic = new TimbreMicrophone({ onError, onSample });
		await mic.enable();
		const stale = env.captures[0].port.onmessage;
		if (reason === "track") env.streams[0].track.dispatchEvent(new Event("ended"));
		if (reason === "context") { env.contexts[0].state = "suspended"; env.contexts[0].onstatechange?.(); }
		if (reason === "processor") env.captures[0].onprocessorerror?.();
		if (reason === "invalid") env.captures[0].send(Float32Array.from({ length: 4096 }, () => NaN));
		if (reason === "missing") vi.advanceTimersByTime(4000);
		if (reason === "pagehide") window.dispatchEvent(new Event("pagehide"));
		await flush();
		expect(mic.state.status).toBe("off");
		expect(env.streams[0].track.stop).toHaveBeenCalledTimes(1);
		expect(env.contexts[0].close).toHaveBeenCalledTimes(1);
		expect(onError).toHaveBeenCalledTimes(reason === "pagehide" ? 0 : 1);
		stale?.({ data: { frame: sine(), time: 1 } });
		expect(onSample).not.toHaveBeenCalled();
	});

	it("continuous silent frames are healthy input and do not trigger the no-data watchdog", async () => {
		const env = environment(), onError = vi.fn(), mic = new TimbreMicrophone({ onError });
		await mic.enable();
		for (let i = 0; i < 10; i++) { env.captures[0].send(new Float32Array(4096)); vi.advanceTimersByTime(1000); }
		expect(mic.state.status).toBe("live");
		expect(onError).not.toHaveBeenCalled();
		await mic.disable();
	});
});

describe("explicit recording", () => {
	it("requires live monitoring, records only on request, preserves bytes, finalizes once and keeps monitoring for another take", async () => {
		const env = environment(), onRecording = vi.fn(), onSample = vi.fn(), mic = new TimbreMicrophone({ onRecording, onSample });
		expect(() => mic.startRecording()).toThrow("先開啟");
		await mic.enable();
		env.captures[0].send(sine());
		expect(env.recordings).toHaveLength(0);
		mic.startRecording(); mic.startRecording();
		expect(env.recordings).toHaveLength(1);
		expect(mic.state.recording).toBe(true);
		env.contexts[0].currentTime = 2;
		env.captures[0].send(sine());
		expect(onSample.mock.lastCall?.[0].recordingSeconds).toBe(2);
		const result = mic.stopRecording(), duplicate = mic.stopRecording();
		expect(duplicate).toBe(result);
		const source = new Blob([new Uint8Array([0, 1, 254, 255])], { type: "audio/webm;codecs=opus" });
		env.recordings[0].finish(source);
		const saved = await result;
		expect(await saved!.blob.arrayBuffer()).toEqual(await source.arrayBuffer());
		expect(saved).toMatchObject({ duration: 2, mimeType: source.type, capture: mic.state.capture });
		expect(saved!.capture).not.toHaveProperty("deviceId");
		expect(onRecording).toHaveBeenCalledTimes(1);
		expect(mic.state).toMatchObject({ status: "live", recording: false });
		expect(env.streams[0].track.stop).not.toHaveBeenCalled();
		mic.startRecording();
		expect(env.recordings).toHaveLength(2);
		await mic.disable();
	});

	it.each(["disable", "dispose", "track"])("%s cancels unfinished recording and suppresses late blob callbacks", async (reason) => {
		const env = environment(), onRecording = vi.fn(), onState = vi.fn(), mic = new TimbreMicrophone({ onRecording, onState });
		await mic.enable(); mic.startRecording();
		const result = mic.stopRecording(), lateStop = env.recordings[0].onstop, lateData = env.recordings[0].ondataavailable;
		const statesBefore = onState.mock.calls.length;
		if (reason === "disable") await mic.disable();
		if (reason === "dispose") await mic.dispose();
		if (reason === "track") env.streams[0].track.dispatchEvent(new Event("ended"));
		lateData?.({ data: new Blob(["stale"]) }); lateStop?.();
		expect(await result).toBeNull();
		expect(onRecording).not.toHaveBeenCalled();
		expect(env.streams[0].track.stop).toHaveBeenCalledTimes(1);
		if (reason === "dispose") {
			expect(onState).toHaveBeenCalledTimes(statesBefore);
			await expect(mic.enable()).rejects.toThrow("已關閉");
		}
	});

	it("automatically stops at 179 seconds with codec headroom and can record again", async () => {
		const env = environment(), onRecording = vi.fn(), mic = new TimbreMicrophone({ onRecording });
		await mic.enable(); mic.startRecording();
		for (let i = 0; i < 178; i++) { env.captures[0].send(new Float32Array(4096)); vi.advanceTimersByTime(1000); }
		expect(env.recordings[0].stop).not.toHaveBeenCalled();
		env.contexts[0].currentTime = 179;
		env.captures[0].send(new Float32Array(4096));
		vi.advanceTimersByTime(1000);
		expect(env.recordings[0].stop).toHaveBeenCalledTimes(1);
		env.recordings[0].finish();
		expect(onRecording.mock.lastCall?.[0].duration).toBe(179);
		mic.startRecording();
		expect(env.recordings).toHaveLength(2);
		await mic.disable();
	});

	it.each(["error", "timeout", "oversize"])("recording %s stops all capture and resolves pending result without publishing", async (reason) => {
		const env = environment(), onError = vi.fn(), onRecording = vi.fn(), mic = new TimbreMicrophone({ onError, onRecording });
		await mic.enable(); mic.startRecording();
		const result = mic.stopRecording();
		if (reason === "error") env.recordings[0].onerror?.();
		if (reason === "oversize") env.recordings[0].ondataavailable?.({ data: { size: 100 * 1024 * 1024 + 1 } as Blob });
		if (reason === "timeout") for (let i = 0; i < 5; i++) { env.captures[0].send(new Float32Array(4096)); vi.advanceTimersByTime(1000); }
		expect(await result).toBeNull();
		expect(mic.state.status).toBe("off");
		expect(onError).toHaveBeenCalledTimes(1);
		expect(onRecording).not.toHaveBeenCalled();
	});

	it("an empty take reports an error while retaining monitoring", async () => {
		const env = environment(), onError = vi.fn(), mic = new TimbreMicrophone({ onError });
		await mic.enable(); mic.startRecording();
		const result = mic.stopRecording();
		env.recordings[0].finish(new Blob());
		expect(await result).toBeNull();
		expect(onError).toHaveBeenCalledTimes(1);
		expect(mic.state.status).toBe("live");
		mic.startRecording();
		expect(env.recordings).toHaveLength(2);
		await mic.disable();
	});

	it("a failed recorder start can be retried without discarding the monitoring session", async () => {
		const env = environment(), mic = new TimbreMicrophone();
		await mic.enable();
		vi.stubGlobal("MediaRecorder", class extends env.Recorder {
			start = vi.fn(() => { throw new Error("device failure"); });
		});
		expect(() => mic.startRecording()).toThrow("無法開始錄音");
		expect(mic.state).toMatchObject({ status: "live", recording: false });
		expect(env.streams[0].track.stop).not.toHaveBeenCalled();
		vi.stubGlobal("MediaRecorder", env.Recorder);
		mic.startRecording();
		expect(mic.state.recording).toBe(true);
		await mic.disable();
	});
});

it("discards an unstable take without stopping monitoring; late old events cannot replace a retry", async () => {
	const env = environment(), onRecording = vi.fn(), mic = new TimbreMicrophone({ onRecording });
	await mic.enable(); mic.startRecording();
	const oldStop = env.recordings[0].onstop, oldData = env.recordings[0].ondataavailable;
	mic.discardRecording();
	expect(mic.state).toMatchObject({ status: "live", recording: false });
	expect(env.streams[0].track.stop).not.toHaveBeenCalled();
	mic.startRecording();
	oldData?.({ data: new Blob(["discarded"]) }); oldStop?.();
	expect(mic.state.recording).toBe(true);
	expect(onRecording).not.toHaveBeenCalled();
	const result = mic.stopRecording();
	env.recordings[1].finish(new Blob(["accepted"], { type: "audio/webm" }));
	expect(await (await result)?.blob.text()).toBe("accepted");
	expect(onRecording).toHaveBeenCalledTimes(1);
	await mic.disable();
});

it("the actual shared tuner worklet delivers zero-valued silence frames at 15 Hz; missing input invents no samples", () => {
	const messages: { frame: Float32Array; time: number; rms: number }[] = [];
	let Processor!: new (options: unknown) => { process(inputs: Float32Array[][]): boolean };
	const globals = {
		Float32Array, sampleRate: 48000, currentTime: 0,
		AudioWorkletProcessor: class { port = { postMessage: (message: (typeof messages)[number]) => messages.push(message) }; },
		registerProcessor: (_name: string, processor: typeof Processor) => { Processor = processor; },
	};
	runInNewContext(readFileSync(new URL("../audio/pitch-capture.worklet.js", import.meta.url), "utf8"), globals);
	const processor = new Processor({ processorOptions: { fftSize: 4096, pollHz: 15 } });
	for (let i = 0; i < 100; i++) processor.process([]);
	 expect(messages).toHaveLength(0);
	for (let i = 0; i < 400; i++) {
		globals.currentTime = i * 128 / 48000;
		processor.process([[new Float32Array(128)]]);
	}
	expect(messages).toHaveLength(15);
	for (const message of messages) {
		expect(message.frame).toHaveLength(4096);
		expect(message.frame.every((value) => value === 0)).toBe(true);
		expect(message.rms).toBe(0);
	}
	expect(messages[1].time - messages[0].time).toBeCloseTo(1 / 15, 8);
});

it("同一收音器停止後重開採用新A4，fake stream實際音高/cents正確",async()=>{
 const env=environment(), samples:TimbreLiveSample[]=[], mic=new TimbreMicrophone({onSample:s=>samples.push(s)});
 try { for(const hz of [415,440,442]) {setTuningHz(hz);await mic.enable();env.captures.at(-1)!.send(sine(.2,hz));expect(samples.at(-1)!.midi).toBe(69);expect(Math.abs(samples.at(-1)!.cents!)).toBeLessThan(.5);expect(mic.state.capture?.tuningHz).toBe(hz);await mic.disable();} } finally { await mic.dispose();setTuningHz(440); }
});
