import { getPlaybackPrefs } from "../stores/playbackPrefsStore";
import { SplitRecorder } from "./takes";
/** Local-only accompaniment audio. Input and synthesis share one audio clock. */
export interface AudioFrame {
  /** Optional synchronous right-channel PCM, never phase-averaged. */
  secondarySamples?: Float32Array;
	samples: Float32Array;
	sampleRate: number;
	sequence: number;
	/** Absolute sample index on this AudioContext, not wall-clock time. */
	firstSample: number;
	/** Time at which the complete causal window became available. */
	availableTime: number;
	centerTime: number;
	rms: number;
	onset: boolean;
	/** The overlap ring was rebuilt after missing source samples. */
	discontinuity?: boolean;
	/** Diagnostic only; a source gap remains a hard follower stop. */
	sourceGap?: {
		kind: "missing_input" | "clock_jump";
		expectedSample: number | null;
		actualSample: number;
		inputLength: number;
	};
}

export interface FileInputOptions {
  /** Probe-only; no product UI enables this until independent gates pass. */
  stereoEvidence?: boolean;
	audible?: boolean;
	/** Absolute time on this instance's AudioContext. */
	startAt?: number;
	offsetSeconds?: number;
	onEnded?: () => void;
}

interface Voice {
	oscillator: OscillatorNode;
	envelope: GainNode;
}

interface ScheduledNote {
	signature: string;
	voices: Set<Voice>;
}

/**
 * A deliberately small local synthesizer, independent from Tone.Transport.
 * Nothing starts in the constructor. open/startMic/startFile are user actions.
 * Every note has its own nodes; equal MIDI pitches never share note-off state.
 */
export class AccompanimentAudio {
 private readonly tuningHz = getPlaybackPrefs().tuningHz;
	private context: AudioContext | null = null;
	private recordingBus: MediaStreamAudioDestinationNode | null = null;
	private recorder: SplitRecorder | null = null;
	private bus: GainNode | null = null;
	private opening: Promise<void> | null = null;
	private contextGeneration = 0;
	private inputGeneration = 0;
	private muted = false;
	private leaseDeadline: number | null = null;
	private notes = new Map<string, ScheduledNote>();
	private capture: AudioWorkletNode | null = null;
	private input: AudioNode | null = null;
	private stream: MediaStream | null = null;
	private file: AudioBufferSourceNode | null = null;
	private inputSink: GainNode | null = null;
	private inputMonitor: GainNode | null = null;
	private inputDrainTimer: ReturnType<typeof setTimeout> | null = null;
	private filePumpTimer: ReturnType<typeof setTimeout> | null = null;
	/** Capture errors stop this session before notifying the UI. */
	onError: ((error: Error) => void) | undefined;

	/** An injectable clock/node factory allows actual offline PCM validation. */
	constructor(
		private readonly contextFactory: () => AudioContext = () =>
			new AudioContext({ latencyHint: "interactive" }),
	) {}

	get now(): number {
		return this.context?.currentTime ?? 0;
	}

	get sampleRate(): number {
		return this.context?.sampleRate ?? 48000;
	}

	get activeNotes(): number {
		return this.notes.size;
	}

	get activeCount(): number {
		return this.notes.size;
	}

	open(): Promise<void> {
		if (this.opening) return this.opening;
		const generation = ++this.contextGeneration;
		const task = this.openContext(generation);
		this.opening = task;
		const settled = () => {
			if (this.opening === task) this.opening = null;
		};
		void task.then(settled, settled);
		return task;
	}

	private async openContext(generation: number): Promise<void> {
		let context = this.context;
		try {
			if (!context || context.state === "closed") {
				context = this.contextFactory();
				this.context = context;
				this.bus = this.createBus(context);
				await context.audioWorklet.addModule(
					new URL("./capture.worklet.js", import.meta.url).href,
				);
			}
			if (generation !== this.contextGeneration) throw Error("已取消音訊準備");
			await context.resume();
			if (generation !== this.contextGeneration) throw Error("已取消音訊準備");
			const activeContext = context;
			const stateChanged = () => {
				if (
					this.context !== activeContext || generation !== this.contextGeneration ||
					activeContext.state === "running"
				) return;
				// A suspended audio clock cannot advance a time-based watchdog.
				// Stop on the state event itself, before any possible resume.
				activeContext.onstatechange = null;
				this.stopInput();
				this.cancelAll();
				this.onError?.(Error("音訊時鐘已暫停，已停止伴奏；請重新開始"));
			};
			activeContext.onstatechange = stateChanged;
			stateChanged();
		} catch (error) {
			if (generation === this.contextGeneration) await this.dispose();
			throw error;
		}
	}

	private createBus(context: AudioContext): GainNode {
		const bus = context.createGain();
		// No session is audible until the controller grants a short lease.
		bus.gain.value = 0;
		bus.connect(context.destination);
		if(this.recordingBus) bus.connect(this.recordingBus);
		return bus;
	}

	/** Audio-clock mute survives a stalled renderer and cannot auto-resume. */
	renewLease(deadline: number): void {
		if (!this.context || !this.bus || this.context.state !== "running")
			throw Error("音訊尚未準備完成");
		const now = this.now;
		if (!Number.isFinite(deadline) || deadline <= now || deadline > now + 0.5)
			throw Error("伴奏音訊租約時間無效");
		if (this.leaseDeadline !== null && now >= this.leaseDeadline) {
			this.cancelAll();
			throw Error("伴奏音訊租約已逾時，請重新開始");
		}
		this.leaseDeadline = deadline;
		this.applyBusGain();
	}

	private applyBusGain(): void {
		if (!this.context || !this.bus) return;
		const now = this.now;
		const leased = this.leaseDeadline !== null && this.leaseDeadline > now;
		this.bus.gain.cancelScheduledValues(now);
		this.bus.gain.setValueAtTime(leased && !this.muted ? 0.5 : 0, now);
		if (leased && this.leaseDeadline !== null)
			this.bus.gain.setValueAtTime(0, this.leaseDeadline);
	}

	setMuted(muted: boolean): void {
		this.muted = muted;
		this.applyBusGain();
	}

	schedule(
		id: string,
		pitches: number[],
		on: number,
		off: number,
		velocity: number,
        sustainVelocity?: number,
	): void {
		const context = this.context,
			bus = this.bus;
		if (!context || !bus || context.state !== "running")
			throw Error("音訊尚未準備完成");
		if (
			!id ||
			pitches.length < 1 ||
			pitches.length > 4 ||
			pitches.some((pitch) => !Number.isInteger(pitch) || pitch < 0 || pitch > 127) ||
			![on, off, velocity].every(Number.isFinite) ||
			on < 0 ||
			off <= on ||
			velocity < 0 ||
			velocity > 127 || (sustainVelocity !== undefined && (!Number.isFinite(sustainVelocity) || sustainVelocity < 0 || sustainVelocity > 127))
		)
			throw Error("伴奏音符或時間無效");
		const signature = JSON.stringify([pitches, on, off, velocity, sustainVelocity]);
		const previous = this.notes.get(id);
		if (previous) {
			if (previous.signature === signature) return;
			throw Error("同一音符已排程，請先取消再更新");
		}
		if (on < context.currentTime - 0.005 || off <= context.currentTime)
			throw Error("伴奏音符已逾時，請停止並重新定位");
		if (this.notes.size >= 128) throw Error("伴奏排程超過上限");
		const note: ScheduledNote = { signature, voices: new Set() };
		this.notes.set(id, note);
		try {
			for (const pitch of pitches) {
				const oscillator = context.createOscillator();
				const envelope = context.createGain();
				const voice = { oscillator, envelope };
				note.voices.add(voice);
				oscillator.type = "triangle";
				oscillator.frequency.setValueAtTime(this.tuningHz * 2 ** ((pitch - 69) / 12), on);
				const start = Math.max(on, context.currentTime);
				const duration = off - start;
				const attack = Math.min(0.008, duration / 4);
				const release = Math.min(0.035, duration / 4);
				const level = (0.14 * velocity) / 127 / Math.sqrt(pitches.length);
				envelope.gain.setValueAtTime(0, start);
				envelope.gain.linearRampToValueAtTime(level, start + attack);
				const sustain = sustainVelocity === undefined ? level * 0.8 : (0.14 * sustainVelocity) / 127 / Math.sqrt(pitches.length);
                if (sustainVelocity !== undefined) envelope.gain.linearRampToValueAtTime(sustain, start + Math.min(0.06, duration / 2));
                envelope.gain.setValueAtTime(sustain, off - release);
				envelope.gain.linearRampToValueAtTime(0, off);
				oscillator.connect(envelope).connect(bus);
				oscillator.onended = () => {
					oscillator.disconnect();
					envelope.disconnect();
					note.voices.delete(voice);
					if (!note.voices.size && this.notes.get(id) === note) this.notes.delete(id);
				};
				oscillator.start(start);
				oscillator.stop(off + 0.005);
			}
		} catch (error) {
			this.cancel(id);
			throw error;
		}
	}

	cancel(id: string): void {
		const note = this.notes.get(id);
		if (!note) return;
		this.notes.delete(id);
		for (const { oscillator, envelope } of note.voices) {
			oscillator.onended = null;
			envelope.gain.cancelScheduledValues(this.now);
			envelope.gain.setValueAtTime(0, this.now);
			// Disconnect is the final safety fence, including a failed start().
			envelope.disconnect();
			oscillator.disconnect();
			try {
				oscillator.stop(this.now);
			} catch {
				// A never-started/already-stopped source is already inaudible.
			}
		}
		note.voices.clear();
	}

	cancelAll(): void {
		const oldBus = this.bus;
		if (oldBus) {
			oldBus.gain.cancelScheduledValues(this.now);
			oldBus.gain.setValueAtTime(0, this.now);
			oldBus.disconnect();
		}
		for (const id of [...this.notes.keys()]) this.cancel(id);
		this.leaseDeadline = null;
		// A new bus prevents a stale source from becoming audible after restart.
		this.bus = this.context && this.context.state !== "closed"
			? this.createBus(this.context)
			: null;
	}

	startRecording(): void {
    if (!this.context || !this.bus || !this.stream || this.recorder) throw Error("請先啟動麥克風，且不要重複錄音。");
    this.recordingBus = this.context.createMediaStreamDestination();
    this.bus.connect(this.recordingBus);
    this.recorder = new SplitRecorder(this.stream, this.recordingBus.stream);
  }
  async stopRecording(): Promise<[Blob, Blob] | null> {
    const recorder=this.recorder; this.recorder=null;
    if(!recorder)return null;
    try { return await recorder.stop(); }
    finally { for(const track of this.recordingBus?.stream.getTracks() ?? []) track.stop(); this.recordingBus?.disconnect(); this.recordingBus=null; }
  }

	async startMic(onFrame: (frame: AudioFrame) => void): Promise<void> {
		this.stopInput();
		const generation = this.inputGeneration;
		await this.open();
		if (generation !== this.inputGeneration) throw Error("已取消收音");
		let incoming: MediaStream;
		try {
			incoming = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
			});
		} catch (error) {
			if (generation !== this.inputGeneration) throw Error("已取消收音", { cause: error });
			const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
			const message = name === "NotAllowedError"
				? "麥克風存取被拒絕，請在系統或瀏覽器設定中允許後重新開始。"
				: name === "NotFoundError"
					? "找不到麥克風，請連接裝置後重新開始。"
					: name === "NotReadableError"
						? "無法讀取麥克風，請檢查裝置是否正被其他程式使用。"
						: "無法啟動麥克風，請檢查裝置與權限後重新開始。";
			throw Error(message, { cause: error });
		}
		if (generation !== this.inputGeneration || !this.context) {
			for (const track of incoming.getTracks()) track.stop();
			throw Error("已取消收音");
		}
		this.stream = incoming;
		try {
			for (const track of incoming.getTracks()) {
				track.onended = () => {
					if (generation !== this.inputGeneration) return;
					this.stopInput();
					this.cancelAll();
					this.onError?.(Error("麥克風連線已結束，已停止伴奏"));
				};
			}
			const source = this.context.createMediaStreamSource(incoming);
			this.input = source;
			this.attachCapture(source, onFrame, generation);
		} catch (error) {
			if (generation === this.inputGeneration) this.stopInput();
			throw error;
		}
	}

	stopMic(): void {
		this.stopInput();
	}

	async decodeFile(file: File): Promise<AudioBuffer> {
		if (!file.size || file.size > 100 * 1024 * 1024) throw Error("請選擇 100 MB 以內的音訊檔案");
		await this.open();
		const context = this.context;
		if (!context) throw Error("音訊已關閉");
		let buffer: AudioBuffer;
		try {
			buffer = await context.decodeAudioData(await file.arrayBuffer());
		} catch (error) {
			if (this.context !== context) throw Error("已取消音訊匯入");
			throw Error("無法解碼錄音檔，請選擇瀏覽器支援的有效音訊檔案。", { cause: error });
		}
		if (this.context !== context) throw Error("已取消音訊匯入");
		if (!Number.isFinite(buffer.duration) || buffer.duration <= 0 || buffer.duration > 1800)
			throw Error("請使用 30 分鐘以內的有效錄音");
		return buffer;
	}

	async startFile(
		buffer: AudioBuffer,
		onFrame: (frame: AudioFrame) => void,
		options: FileInputOptions = {},
	): Promise<void> {
		this.stopInput();
		const generation = this.inputGeneration;
		await this.open();
		const context = this.context;
		if (generation !== this.inputGeneration || !context) throw Error("已取消檔案播放");
		const start = options.startAt ?? context.currentTime + 0.03;
		const offset = options.offsetSeconds ?? 0;
		if (
			!Number.isFinite(buffer.duration) || buffer.duration <= 0 || buffer.duration > 1800 ||
			!Number.isFinite(buffer.sampleRate) || buffer.sampleRate < 8000 || buffer.sampleRate > 192000 ||
			!Number.isInteger(buffer.numberOfChannels) || buffer.numberOfChannels < 1 ||
			!Number.isFinite(start) || start < context.currentTime ||
			!Number.isFinite(offset) || offset < 0 || offset >= buffer.duration
		)
			throw Error("檔案播放起點或長度無效");
		try {
			const source = context.createBufferSource();
			source.buffer = buffer;
			this.file = source;
			this.input = source;
			// File replay is an explicit causal PCM adapter. A file already has
			// samples and does not need to be recaptured through the render graph.
			// Microphone input continues to use the strict AudioWorklet adapter.
			const sink = context.createGain();
			sink.gain.value = 0;
			this.inputSink = sink;
			source.connect(sink).connect(context.destination);
			if (options.audible) {
				const monitor = context.createGain();
				monitor.gain.value = 0.5;
				this.inputMonitor = monitor;
				source.connect(monitor).connect(context.destination);
			}
			this.attachFileFrames(buffer, source, onFrame, generation, start, offset, options.onEnded, options.stereoEvidence===true);
			source.start(start, offset);
		} catch (error) {
			if (generation === this.inputGeneration) this.stopInput();
			throw error;
		}
	}

	private attachFileFrames(
		buffer: AudioBuffer,
		source: AudioBufferSourceNode,
		onFrame: (frame: AudioFrame) => void,
		generation: number,
		start: number,
		offset: number,
		onEnded: (() => void) | undefined,
    stereoEvidence: boolean,
	): void {
		const context = this.context;
		if (!context) throw Error("音訊已關閉");
		const channel = buffer.getChannelData(0);
    const secondary = stereoEvidence && buffer.numberOfChannels===2 ? buffer.getChannelData(1) : null;
		const rate = context.sampleRate;
		const hop = Math.max(128, Math.round(rate / 50));
		const endTime = start + buffer.duration - offset;
		const endSample = Math.floor(endTime * rate);
		let nextSample = Math.ceil(start * rate);
		let sequence = 0;
		let previousRms = 0;
		let sourceEnded = false;
		const alive = () => generation === this.inputGeneration && this.context === context;
		const fail = (error: Error) => {
			if (!alive()) return;
			this.stopInput();
			this.cancelAll();
			this.onError?.(error);
		};
		const pump = () => {
			if (!alive()) return;
			if (this.filePumpTimer !== null) clearTimeout(this.filePumpTimer);
			this.filePumpTimer = null;
			let emitted = 0;
			while (nextSample + 2048 <= endSample && (nextSample + 2048) / rate <= context.currentTime + 1e-9) {
				const availableTime = (nextSample + 2048) / rate;
				if (context.currentTime - availableTime > 0.15 || emitted >= 8) {
					fail(Error("錄音跟奏處理逾時，已停止伴奏；請重新開始"));
					return;
				}
				const samples = new Float32Array(2048);
        const secondarySamples=secondary ? new Float32Array(2048) : undefined;
				// BufferSource resamples for output. Analysis uses the same context
				// sample grid and causal linear interpolation for differing rates.
				// A right interpolation tap is used only when already available.
				const lastAvailableSource = Math.min(channel.length - 1,
					Math.floor((availableTime - start + offset) * buffer.sampleRate + 1e-7));
				let energy = 0;
				for (let i = 0; i < samples.length; i++) {
					const position = Math.max(0, (offset + (nextSample + i) / rate - start) * buffer.sampleRate);
					const left = Math.min(lastAvailableSource, Math.floor(position));
					const right = Math.min(lastAvailableSource, left + 1);
					const fraction = position - Math.floor(position);
					const value = channel[left] * (1 - fraction) + channel[right] * fraction;
					if (!Number.isFinite(value)) {
						fail(Error("錄音包含無效取樣，已停止伴奏"));
						return;
					}
					samples[i] = value;
          if(secondarySamples&&secondary){
            const sample=secondary[left]*(1-fraction)+secondary[right]*fraction;
            if(!Number.isFinite(sample)){fail(Error("錄音包含無效取樣，已停止伴奏"));return;}
            secondarySamples[i]=sample;
          }
					energy += value * value;
				}
				const rms = Math.sqrt(energy / samples.length);
				const frame: AudioFrame = {
					samples, secondarySamples, sampleRate: rate, firstSample: nextSample,
					availableTime, centerTime: (nextSample + 1024) / rate,
					sequence: sequence++, rms,
					onset: rms > 0.003 && rms > previousRms * 1.6,
					discontinuity: false,
				};
				previousRms = rms;
				nextSample += hop;
				emitted++;
				try { onFrame(frame); }
				catch (error) {
					fail(error instanceof Error ? error : Error(String(error)));
					return;
				}
				if (!alive()) return;
			}
			if (sourceEnded && nextSample + 2048 > endSample) {
				this.stopInput();
				onEnded?.();
				return;
			}
			this.filePumpTimer = setTimeout(pump, 5);
		};
		source.onended = () => {
			if (!alive()) return;
			sourceEnded = true;
			pump();
		};
		this.filePumpTimer = setTimeout(pump, 5);
	}

	private attachCapture(source: AudioNode, onFrame: (frame: AudioFrame) => void, generation: number): void {
		const context = this.context;
		if (!context) throw Error("音訊已關閉");
		const capture = new AudioWorkletNode(context, "score-accompaniment-capture");
		const sink = context.createGain();
		sink.gain.value = 0;
		this.capture = capture;
		this.inputSink = sink;
		let sequence = -1;
		let firstSample = -1;
		const pending: { frame: AudioFrame; receivedAt: number }[] = [];
		const fail = (error: Error) => {
			if (generation !== this.inputGeneration || this.context !== context) return;
			this.stopInput();
			this.cancelAll();
			this.onError?.(error);
		};
		const drain = () => {
			if (generation !== this.inputGeneration || this.context !== context) return;
			if (this.inputDrainTimer !== null) clearTimeout(this.inputDrainTimer);
			this.inputDrainTimer = null;
			while (pending.length) {
				const next = pending[0];
				if (performance.now() - next.receivedAt >= 100) {
					fail(Error("音訊時鐘等待逾時，已停止伴奏"));
					return;
				}
				// The rendering thread can post before the main thread's quantized
				// currentTime catches up. Preserve order and wait; never discard a
				// valid window or pass future samples to the follower.
				if (next.frame.availableTime > context.currentTime + 1e-9) break;
				pending.shift();
				try {
					onFrame(next.frame);
				} catch (error) {
					fail(error instanceof Error ? error : Error(String(error)));
					return;
				}
				if (generation !== this.inputGeneration || this.context !== context) return;
			}
			if (pending.length) this.inputDrainTimer = setTimeout(drain, 2);
		};
		capture.port.onmessage = ({ data }: MessageEvent<unknown>) => {
			if (generation !== this.inputGeneration || this.context !== context) return;
			const frame = readFrame(data, context.sampleRate);
			if (!frame) {
				fail(Error("音訊資料無效，已停止伴奏"));
				return;
			}
			if (
				frame.sequence !== sequence + 1 || frame.firstSample <= firstSample ||
				(firstSample >= 0 && !frame.discontinuity &&
					frame.firstSample - firstSample !== Math.max(128, Math.round(context.sampleRate / 50)))
			) {
				fail(Error("音訊序列或取樣時鐘有缺段，已停止伴奏"));
				return;
			}
			if (!Number.isFinite(context.currentTime) || frame.availableTime - context.currentTime > 0.05 || pending.length >= 4) {
				fail(Error("音訊時鐘差距或等待佇列超出範圍，已停止伴奏"));
				return;
			}
			sequence = frame.sequence;
			firstSample = frame.firstSample;
			pending.push({ frame, receivedAt: performance.now() });
			drain();
		};
		capture.onprocessorerror = () => {
			if (generation !== this.inputGeneration) return;
			this.stopInput();
			this.cancelAll();
			this.onError?.(Error("音訊擷取中斷，已停止伴奏"));
		};
		source.connect(capture);
		capture.connect(sink).connect(context.destination);
	}

	stopInput(): void {
		this.inputGeneration++;
		if (this.inputDrainTimer !== null) clearTimeout(this.inputDrainTimer);
		this.inputDrainTimer = null;
		if (this.filePumpTimer !== null) clearTimeout(this.filePumpTimer);
		this.filePumpTimer = null;
		const source = this.file;
		this.file = null;
		if (source) {
			source.onended = null;
			try { source.stop(); } catch { /* It may not have started yet. */ }
		}
		for (const track of this.stream?.getTracks() ?? []) {
			track.onended = null;
			track.stop();
		}
		this.stream = null;
		if (this.capture) {
			this.capture.port.onmessage = null;
			this.capture.onprocessorerror = null;
			this.capture.port.close();
			this.capture.disconnect();
		}
		this.input?.disconnect();
		this.inputSink?.disconnect();
		this.inputMonitor?.disconnect();
		this.capture = null;
		this.input = null;
		this.inputSink = null;
		this.inputMonitor = null;
	}

	async dispose(): Promise<void> {
    const recording = this.stopRecording();
		this.contextGeneration++;
		this.opening = null;
		if (this.context) this.context.onstatechange = null;
		this.stopInput();
		const context = this.context;
		this.cancelAll();
		this.bus?.disconnect();
		this.context = null;
		this.bus = null;
		try { await recording; } finally { if (context && context.state !== "closed") await context.close(); }
	}
}

/** Strict boundary for messages from the audio worklet. */
export function readFrame(value: unknown, sampleRate: number): AudioFrame | null {
	if (!value || typeof value !== "object") return null;
	const frame = value as Partial<AudioFrame>;
	if (
		!(frame.samples instanceof Float32Array) || frame.samples.length !== 2048 ||
		frame.sampleRate !== sampleRate ||
		!Number.isSafeInteger(frame.sequence) || (frame.sequence ?? -1) < 0 ||
		!Number.isSafeInteger(frame.firstSample) || (frame.firstSample ?? -1) < 0 ||
		(frame.firstSample ?? 0) > Number.MAX_SAFE_INTEGER - 2048 ||
		typeof frame.availableTime !== "number" || !Number.isFinite(frame.availableTime) ||
		typeof frame.centerTime !== "number" || !Number.isFinite(frame.centerTime) ||
		typeof frame.rms !== "number" || !Number.isFinite(frame.rms) || frame.rms < 0 ||
		typeof frame.onset !== "boolean" ||
		(frame.discontinuity !== undefined && typeof frame.discontinuity !== "boolean") ||
		Math.abs(frame.availableTime - ((frame.firstSample ?? 0) + 2048) / sampleRate) > 1e-7 ||
		Math.abs(frame.centerTime - ((frame.firstSample ?? 0) + 1024) / sampleRate) > 1e-7 ||
		frame.samples.some((sample) => !Number.isFinite(sample))
	) return null;
	return frame as AudioFrame;
}
