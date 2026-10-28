import { frequencyMidi, midiHz } from "../utils/tuning";
import { getPlaybackPrefs } from "../stores/playbackPrefsStore";
import { PitchDetector } from "pitchy";
import { dbfs } from "./analysis";

export interface TimbreCaptureInfo {
 tuningHz?: number;
	deviceLabel: string;
	sampleRate: number;
	channelCount?: number;
	echoCancellation?: boolean;
	noiseSuppression?: boolean;
	autoGainControl?: boolean;
}
export interface TimbreMicrophoneState {
	status: "off" | "requesting" | "live";
	recording: boolean;
	capture?: TimbreCaptureInfo;
}
export interface TimbreLiveSample {
	/** End of the analysis window, in AudioContext seconds. */
	time: number;
	sampleRate: number;
	rms: number;
	peak: number;
	rmsDbfs: number | null;
	peakDbfs: number | null;
	hz: number | null;
	midi: number | null;
	cents: number | null;
	clarity: number;
	clipped: boolean;
	silent: boolean;
	recordingSeconds: number;
}
export interface TimbreRecording {
	/** Original MediaRecorder bytes, potentially lossy; never normalized. */
	blob: Blob;
	name: string;
	mimeType: string;
	duration: number;
	capture: TimbreCaptureInfo;
}
export interface TimbreMicrophoneCallbacks {
	onState?: (state: TimbreMicrophoneState) => void;
	onSample?: (sample: TimbreLiveSample) => void;
	onRecording?: (recording: TimbreRecording) => void;
	/** Asynchronous device/recording failures. enable() failures reject instead. */
	onError?: (error: Error) => void;
}

interface CaptureSession {
	generation: number;
	stream: MediaStream;
	context: AudioContext;
	source: MediaStreamAudioSourceNode | null;
	capture: AudioWorkletNode | null;
	sink: GainNode | null;
	info: TimbreCaptureInfo;
	ended: () => void;
	closed: boolean;
	watchdog: ReturnType<typeof setInterval> | null;
	lastFrameAt: number;
}
interface RecordingSession {
	recorder: MediaRecorder;
	chunks: Blob[];
	size: number;
	started: number;
	duration: number | null;
	timer: ReturnType<typeof setTimeout> | null;
	stopTimer: ReturnType<typeof setTimeout> | null;
	result: Promise<TimbreRecording | null>;
	resolve: (result: TimbreRecording | null) => void;
}
const FRAME_SIZE = 4096;
// Leave room for codec padding within the importer's 180-second duration limit.
const MAX_RECORDING_MS = 179_000;
const MAX_BYTES = 100 * 1024 * 1024;
const cancelled = () => new DOMException("已取消麥克風收音", "AbortError");

function microphoneError(error: unknown): Error {
	const name = error instanceof Error ? error.name : "";
	const messages: Record<string, string> = {
		NotAllowedError: "麥克風權限未開放，請在系統與瀏覽器設定允許收音後重試。",
		NotFoundError: "找不到可用的麥克風，請接上裝置後重試。",
		NotReadableError: "無法讀取麥克風，請確認裝置連線及是否被其他程式占用。",
		SecurityError: "目前環境不允許麥克風收音，請使用桌面程式或本機安全頁面。",
	};
	return new Error(messages[name] ?? "無法啟動麥克風，請檢查收音裝置與權限後重試。", { cause: error });
}

/**
 * Explicit, local microphone monitoring and independent user-started recording.
 * Reuses the tuner's PCM worklet and Pitchy. No audio is sent to the speakers;
 * monitoring does not construct a MediaRecorder or retain audio frames.
 */
export class TimbreMicrophone {
 private tuningHz = getPlaybackPrefs().tuningHz;
	private generation = 0;
	private pending: Promise<void> | null = null;
	private session: CaptureSession | null = null;
	private recordingSession: RecordingSession | null = null;
	private disposed = false;
	private snapshot: TimbreMicrophoneState = { status: "off", recording: false };
	private readonly pagehide = () => { void this.disable(); };

	constructor(private readonly callbacks: TimbreMicrophoneCallbacks = {}) {}

	get state(): TimbreMicrophoneState { return this.snapshot; }

	/** Call only in response to the user's microphone-enable action. */
	enable(): Promise<void> {
		if (this.disposed) return Promise.reject(new Error("收音工作區已關閉"));
		if (this.pending) return this.pending;
		if (this.session) return Promise.resolve();
		this.tuningHz = getPlaybackPrefs().tuningHz;
		const generation = ++this.generation;
		this.update({ status: "requesting", recording: false });
		if (typeof window !== "undefined") window.addEventListener("pagehide", this.pagehide);
		const task = this.open(generation);
		this.pending = task;
		const settled = () => { if (this.pending === task) this.pending = null; };
		void task.then(settled, settled);
		return task;
	}

	private async open(generation: number): Promise<void> {
		let stream: MediaStream | null = null;
		let owned: CaptureSession | null = null;
		try {
			if (!navigator.mediaDevices?.getUserMedia) throw new Error("收音介面不可用");
			stream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
				video: false,
			});
			if (generation !== this.generation) throw cancelled();
			const track = stream.getAudioTracks()[0];
			if (!track || track.readyState === "ended") throw new Error("麥克風未提供有效音訊軌");
			const settings = track.getSettings();
			const context = new AudioContext();
			owned = {
				generation, stream, context, source: null, capture: null, sink: null,
				info: {
					tuningHz: this.tuningHz,
					deviceLabel: track.label || "麥克風",
					sampleRate: settings.sampleRate ?? context.sampleRate,
					channelCount: settings.channelCount,
					echoCancellation: settings.echoCancellation,
					noiseSuppression: settings.noiseSuppression,
					autoGainControl: settings.autoGainControl,
				},
				ended: () => this.fail(generation, "麥克風已中斷，請重新開啟收音。"),
				closed: false, watchdog: null, lastFrameAt: Date.now(),
			};
			this.session = owned;
			for (const item of stream.getTracks()) item.addEventListener("ended", owned.ended);
			await context.audioWorklet.addModule(new URL("../audio/pitch-capture.worklet.js", import.meta.url).href);
			if (generation !== this.generation) throw cancelled();
			const detector = PitchDetector.forFloat32Array(FRAME_SIZE);
			const capture = new AudioWorkletNode(context, "score-pitch-capture", {
				processorOptions: { fftSize: FRAME_SIZE, pollHz: 15 },
			});
			owned.capture = capture;
			const active = owned;
			capture.port.onmessage = ({ data }) => {
				if (this.session !== active || this.snapshot.status !== "live") return;
				if (!(data?.frame instanceof Float32Array) || data.frame.length !== FRAME_SIZE ||
					!Number.isFinite(data.time) || data.frame.some((v: number) => !Number.isFinite(v))) {
					this.fail(generation, "收到無效的收音資料，已停止麥克風；請重試。");
					return;
				}
				active.lastFrameAt = Date.now();
				let sum = 0, peak = 0;
				for (const value of data.frame) { sum += value * value; peak = Math.max(peak, Math.abs(value)); }
				const rms = Math.sqrt(sum / FRAME_SIZE), silent = rms < 0.0001;
				const [candidate, confidence] = silent ? [0, 0] : detector.findPitch(data.frame, context.sampleRate);
				const clarity = Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0;
				const hz = !silent && clarity >= 0.85 && candidate >= 50 && candidate <= 4000 ? candidate : null;
				const midi = hz === null ? null : Math.round(frequencyMidi(hz, this.tuningHz));
				this.callbacks.onSample?.({
					time: data.time, sampleRate: context.sampleRate, rms, peak,
					rmsDbfs: dbfs(rms), peakDbfs: dbfs(peak), hz, midi,
					cents: hz === null || midi === null ? null : 1200 * Math.log2(hz / (midiHz(midi, this.tuningHz))),
					clarity, clipped: peak >= 0.999, silent,
					recordingSeconds: this.recordingSession ? this.recordingSession.duration ?? Math.max(0, context.currentTime - this.recordingSession.started) : 0,
				});
			};
			capture.onprocessorerror = () => this.fail(generation, "即時音訊分析中斷，已停止麥克風；請重試。");
			owned.sink = context.createGain();
			owned.sink.gain.value = 0;
			owned.source = context.createMediaStreamSource(stream);
			owned.source.connect(capture);
			capture.connect(owned.sink).connect(context.destination);
			await context.resume();
			if (generation !== this.generation) throw cancelled();
			if (context.state !== "running") throw new Error("音訊時鐘未啟動");
			context.onstatechange = () => {
				if (context.state !== "running") this.fail(generation, "收音已暫停，請重新開啟麥克風。");
			};
			owned.lastFrameAt = Date.now();
			owned.watchdog = setInterval(() => {
				if (Date.now() - active.lastFrameAt > 3000) this.fail(generation, "麥克風未傳回音訊資料，已停止收音；請檢查裝置後重試。");
			}, 1000);
			this.update({ status: "live", recording: false, capture: { ...owned.info } });
		} catch (error) {
			if (owned) await this.closeSession(owned);
			else stream?.getTracks().forEach((track) => { track.stop(); });
			if (generation !== this.generation) throw cancelled();
			await this.disable();
			throw microphoneError(error);
		}
	}

	startRecording(): void {
		const session = this.session;
		if (!session || this.snapshot.status !== "live") throw new Error("請先開啟麥克風，再開始逐弦錄音。");
		if (this.recordingSession) return;
		if (typeof MediaRecorder === "undefined") throw new Error("目前環境不支援錄音，仍可即時監看或匯入錄音檔。");
		let recorder: MediaRecorder;
		try {
			const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
			recorder = new MediaRecorder(session.stream, mimeType ? { mimeType } : undefined);
		} catch (error) { throw new Error("無法建立錄音，請重試或改用匯入音訊。", { cause: error }); }
		let resolve!: (result: TimbreRecording | null) => void;
		const result = new Promise<TimbreRecording | null>((done) => { resolve = done; });
		const recording: RecordingSession = {
			recorder, chunks: [], size: 0, started: session.context.currentTime, duration: null,
			timer: null, stopTimer: null, result, resolve,
		};
		this.recordingSession = recording;
		recorder.ondataavailable = ({ data }) => {
			if (this.recordingSession !== recording || !data.size) return;
			recording.size += data.size;
			if (recording.size > MAX_BYTES) { this.fail(session.generation, "錄音超過 100 MB，已停止收音；請縮短錄音後重試。"); return; }
			recording.chunks.push(data);
		};
		recorder.onerror = () => this.fail(session.generation, "錄音發生錯誤，已停止收音；請重試或改用匯入音訊。");
		recorder.onstop = () => {
			if (this.recordingSession !== recording || this.session !== session) return;
			const duration = recording.duration ?? Math.max(0, session.context.currentTime - recording.started);
			const mimeType = recorder.mimeType || recording.chunks[0]?.type || "";
			const blob = new Blob(recording.chunks, { type: mimeType });
			this.detachRecording(recording);
			this.update({ ...this.snapshot, recording: false });
			if (!blob.size) { recording.resolve(null); this.callbacks.onError?.(new Error("錄音沒有可用資料，請重新錄製。")); return; }
			const saved: TimbreRecording = {
				blob, mimeType, duration, capture: { ...session.info },
				name: `逐弦錄音-${Date.now()}.${mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm"}`,
			};
			recording.resolve(saved);
			if (!this.disposed) this.callbacks.onRecording?.(saved);
		};
		try { recorder.start(1000); }
		catch (error) {
			this.cancelRecording();
			throw new Error("無法開始錄音，請重試或改用匯入音訊。", { cause: error });
		}
		recording.timer = setTimeout(() => { void this.stopRecording(); }, MAX_RECORDING_MS);
		this.update({ ...this.snapshot, recording: true });
	}

	/** Finalize once and retain live monitoring. UI should consume onRecording only. */
	stopRecording(): Promise<TimbreRecording | null> {
		const recording = this.recordingSession;
		if (!recording) return Promise.resolve(null);
		if (recording.duration !== null) return recording.result;
		recording.duration = Math.max(0, (this.session?.context.currentTime ?? recording.started) - recording.started);
		if (recording.timer) clearTimeout(recording.timer);
		recording.timer = null;
		recording.stopTimer = setTimeout(() => {
			if (this.recordingSession === recording) this.fail(this.generation, "錄音未能完成，已停止收音；請重試。");
		}, 5000);
		try { if (recording.recorder.state !== "inactive") recording.recorder.stop(); }
		catch { this.fail(this.generation, "無法完成錄音，已停止收音；請重試。"); }
		return recording.result;
	}

	/** Synchronously invalidates callbacks and discards an unfinished recording. */
	discardRecording(): void {
		this.cancelRecording();
		this.update({ ...this.snapshot, recording: false });
	}

	/** Synchronously invalidates callbacks and discards an unfinished recording. */
	async disable(): Promise<void> {
		this.generation++;
		this.pending = null;
		const session = this.session;
		this.session = null;
		this.cancelRecording();
		if (typeof window !== "undefined") window.removeEventListener("pagehide", this.pagehide);
		this.update({ status: "off", recording: false });
		if (session) await this.closeSession(session);
	}

	async dispose(): Promise<void> {
		this.disposed = true;
		await this.disable();
	}

	private update(state: TimbreMicrophoneState): void {
		this.snapshot = state;
		if (!this.disposed) this.callbacks.onState?.(state);
	}
	private fail(generation: number, message: string): void {
		if (generation !== this.generation || this.disposed) return;
		void this.disable();
		this.callbacks.onError?.(new Error(message));
	}
	private detachRecording(recording: RecordingSession): void {
		if (recording.timer) clearTimeout(recording.timer);
		if (recording.stopTimer) clearTimeout(recording.stopTimer);
		recording.recorder.ondataavailable = null;
		recording.recorder.onstop = null;
		recording.recorder.onerror = null;
		recording.chunks = [];
		if (this.recordingSession === recording) this.recordingSession = null;
	}
	private cancelRecording(): void {
		const recording = this.recordingSession;
		if (!recording) return;
		this.detachRecording(recording);
		try { if (recording.recorder.state !== "inactive") recording.recorder.stop(); } catch { /* Already stopped. */ }
		recording.resolve(null);
	}
	private async closeSession(session: CaptureSession): Promise<void> {
		if (session.closed) return;
		session.closed = true;
		if (session.watchdog) clearInterval(session.watchdog);
		session.context.onstatechange = null;
		for (const track of session.stream.getTracks()) {
			track.removeEventListener("ended", session.ended);
			track.stop();
		}
		session.source?.disconnect();
		if (session.capture) {
			session.capture.onprocessorerror = null;
			session.capture.port.onmessage = null;
			session.capture.port.close();
			session.capture.disconnect();
		}
		session.sink?.disconnect();
		if (session.context.state !== "closed") {
			try { await session.context.close(); } catch { /* Tracks and nodes already detached. */ }
		}
	}
}
