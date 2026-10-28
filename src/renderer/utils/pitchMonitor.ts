import { frequencyMidi, midiHz } from "../utils/tuning";
import { getPlaybackPrefs } from "../stores/playbackPrefsStore";
/**
 * Explicit microphone lifecycle: AudioWorklet captures raw frames on the audio clock.
 * Pitchy estimates monophonic pitch on receipt (~30 Hz); no recording is persisted.
 * Offline timbre FFT uses its separate Worker. This is not polyphonic transcription.
 */

import { PitchDetector } from "pitchy";

export interface PitchSample {
	/** Unix epoch ms */
	t: number;
	/** detected frequency in Hz, or null if no clear pitch */
	hz: number | null;
	/** MIDI note number (60 = C4), or null */
	midi: number | null;
	/** cents off from nearest semitone (-50 ~ +50), or null */
	cents: number | null;
	/** 0..1 confidence from pitchy */
	clarity: number;
	onset?: boolean;
	rms?: number;
}

export interface PitchMonitorOptions {
	/** Frames per second delivered by the AudioWorklet (default 30) */
	pollHz?: number;
	/** clarity 必須 ≥ 此值才視為有效音 (default 0.85) */
	minClarity?: number;
	/** Pitch detection frame size — 影響時間解析度 vs 頻率解析度 trade-off
	 *  (default 2048 → 約 46ms 窗口 @ 44.1kHz, 適合 60Hz 以上的音高) */
	fftSize?: number;
}

export class PitchMonitor {
 private readonly tuningHz = getPlaybackPrefs().tuningHz;
	private generation = 0;
	private startTask: Promise<void> | null = null;
	private audioCtx: AudioContext | null = null;
	private capture: AudioWorkletNode | null = null;
	private silentSink: GainNode | null = null;
	private mediaStream: MediaStream | null = null;
	private detector: PitchDetector<Float32Array<ArrayBuffer>> | null = null;

	private listeners = new Set<(s: PitchSample) => void>();
	private opts: Required<PitchMonitorOptions>;

	constructor(options: PitchMonitorOptions = {}) {
		this.opts = {
			pollHz: options.pollHz ?? 30,
			minClarity: options.minClarity ?? 0.85,
			fftSize: options.fftSize ?? 2048,
		};
		if (
			![256, 512, 1024, 2048, 4096, 8192, 16384].includes(this.opts.fftSize) ||
			!Number.isFinite(this.opts.pollHz) ||
			this.opts.pollHz < 1 ||
			this.opts.pollHz > 120 ||
			!Number.isFinite(this.opts.minClarity) ||
			this.opts.minClarity < 0 ||
			this.opts.minClarity > 1
		)
			throw Error("音訊擷取設定無效");
	}

	/** Subscribe to pitch samples. Returns unsubscribe fn. */
	onSample(cb: (s: PitchSample) => void): () => void {
		this.listeners.add(cb);
		return () => this.listeners.delete(cb);
	}

	/** Concurrent starts share one request; stop invalidates only its own generation. */
	start(): Promise<void> {
		if (this.startTask) return this.startTask;
		if (this.audioCtx) return Promise.resolve();
		const generation = ++this.generation;
		const task = this.open(generation);
		this.startTask = task;
		const settled = () => {
			if (this.startTask === task) this.startTask = null;
		};
		void task.then(settled, settled);
		return task;
	}

	private async open(generation: number): Promise<void> {
		try {
			const incoming = await navigator.mediaDevices.getUserMedia({
				audio: {
					echoCancellation: false,
					noiseSuppression: false,
					autoGainControl: false,
				},
			});
			if (generation !== this.generation) {
				incoming.getTracks().forEach((t) => {
					t.stop();
				});
				throw Error("已取消收音");
			}
			this.mediaStream = incoming;
			const context = new AudioContext();
			this.audioCtx = context;
			await context.audioWorklet.addModule(
				new URL("../audio/pitch-capture.worklet.js", import.meta.url).href,
			);
			if (generation !== this.generation) throw Error("已取消收音");
			this.detector = PitchDetector.forFloat32Array(this.opts.fftSize);
			const capture = new AudioWorkletNode(context, "score-pitch-capture", {
				processorOptions: {
					pollHz: this.opts.pollHz,
					fftSize: this.opts.fftSize,
				},
			});
			this.capture = capture;
			const sink = context.createGain();
			sink.gain.value = 0;
			this.silentSink = sink;
			const origin = Date.now() - context.currentTime * 1000;
			capture.port.onmessage = ({ data }) => {
				if (generation !== this.generation || !this.detector) return;
				const [hz, clarity] = this.detector.findPitch(
					data.frame,
					context.sampleRate,
				);
				const valid = clarity >= this.opts.minClarity && hz > 30 && hz < 4000;
				const midi = valid ? Math.round(frequencyMidi(hz, this.tuningHz)) : null;
				const sample: PitchSample = {
					t: origin + data.time * 1000,
					hz: valid ? hz : null,
					midi,
					cents:
						midi === null
							? null
							: 1200 * Math.log2(hz / (midiHz(midi, this.tuningHz))),
					clarity,
					onset: data.onset,
					rms: data.rms,
				};
				this.listeners.forEach((listener) => {
					listener(sample);
				});
			};
			context.createMediaStreamSource(incoming).connect(capture);
			capture.connect(sink).connect(context.destination);
			await context.resume();
			if (generation !== this.generation) throw Error("已取消收音");
		} catch (error) {
			// A cancelled old request must never tear down a newer session.
			if (generation === this.generation) await this.stop();
			throw Error(`無法啟動音訊背景擷取：${String(error)}`);
		}
	}

	async stop(): Promise<void> {
		this.generation++;
		this.startTask = null;
		const context = this.audioCtx,
			capture = this.capture,
			sink = this.silentSink,
			stream = this.mediaStream;
		// Detach synchronously: concurrent stop is idempotent; restart may proceed
		// while the old AudioContext finishes closing.
		this.audioCtx = null;
		this.capture = null;
		this.silentSink = null;
		this.mediaStream = null;
		this.detector = null;
		stream?.getTracks().forEach((t) => {
			t.stop();
		});
		if (capture) {
			capture.port.onmessage = null;
			capture.port.close();
			capture.disconnect();
		}
		sink?.disconnect();
		if (context && context.state !== "closed") await context.close();
	}
}

/** MIDI 數字 → 人類可讀音名 (e.g. 60 → "C4"). */
export function midiToName(midi: number): string {
	const NAMES = [
		"C",
		"C♯",
		"D",
		"D♯",
		"E",
		"F",
		"F♯",
		"G",
		"G♯",
		"A",
		"A♯",
		"B",
	];
	const octave = Math.floor(midi / 12) - 1;
	return `${NAMES[midi % 12]}${octave}`;
}
