import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { TimbreWorkspace } from "../../src/renderer/timbre/TimbreWorkspace";
import { history } from "../../src/renderer/timbre/storage";
import { TimbreMicrophone, type TimbreLiveSample, type TimbreMicrophoneCallbacks, type TimbreMicrophoneState } from "../../src/renderer/timbre/liveMicrophone";

// Test-only entry; no production import of this file. Never calls native getUserMedia.
const host = document.getElementById("root")!;
const NativeContext = window.AudioContext;
const contexts: AudioContext[] = [];
const gains: { context: AudioContext; gain: GainNode }[] = [];
window.AudioContext = class extends NativeContext {
  constructor(options?: AudioContextOptions) { super(options); contexts.push(this); }
  createGain() { const gain = super.createGain(); gains.push({ context: this, gain }); return gain; }
};
const liveSamples: (TimbreLiveSample & { receivedAt: number })[] = [];
const liveStates: TimbreMicrophoneState[] = [];
const observed = new WeakSet<TimbreMicrophone>();
const nativeEnable = TimbreMicrophone.prototype.enable;
TimbreMicrophone.prototype.enable = function () {
  if (!observed.has(this)) {
    observed.add(this);
    const callbacks = (this as unknown as { callbacks: TimbreMicrophoneCallbacks }).callbacks;
    const onSample = callbacks.onSample, onState = callbacks.onState;
    callbacks.onSample = sample => { liveSamples.push({ ...sample, receivedAt: performance.now() }); onSample?.(sample); };
    callbacks.onState = state => { liveStates.push({ ...state }); onState?.(state); };
  }
  return nativeEnable.call(this);
};
type Signal = { frequency: number; amplitude: number; waveform: OscillatorType };
let signal: Signal = { frequency: 740, amplitude: .25, waveform: "sine" };
type Producer = { context: AudioContext; oscillator: OscillatorNode; gain: GainNode; stream: MediaStream; stops: number };
const producers: Producer[] = [];
const requests: { constraints: MediaStreamConstraints; mode: string }[] = [];
let mode: "ready" | "deny" | "pending" = "ready";
const pending: { resolve: (value: MediaStream) => void; resolved: boolean }[] = [];
async function makeStream(): Promise<MediaStream> {
  const context = new NativeContext({ sampleRate: 48000 });
  const oscillator = context.createOscillator(), gain = context.createGain(), destination = context.createMediaStreamDestination();
  oscillator.frequency.value = signal.frequency; oscillator.type = signal.waveform; gain.gain.value = signal.amplitude;
  oscillator.connect(gain).connect(destination); oscillator.start(); await context.resume();
  const producer: Producer = { context, oscillator, gain, stream: destination.stream, stops: 0 };
  producers.push(producer);
  for (const track of destination.stream.getTracks()) {
    const nativeStop = track.stop.bind(track);
    track.stop = () => { producer.stops++; nativeStop(); oscillator.stop(); if (context.state !== "closed") void context.close(); };
  }
  return destination.stream;
}
Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async (constraints: MediaStreamConstraints) => {
  requests.push({ constraints, mode });
  if (mode === "deny") throw new DOMException("QA 模擬拒絕，未要求實體麥克風", "NotAllowedError");
  if (mode === "pending") return new Promise<MediaStream>(resolve => pending.push({ resolve, resolved: false }));
  return makeStream();
} });

const NativeRecorder = window.MediaRecorder;
const recorders: { recorder: MediaRecorder; chunks: Blob[]; starts: number; stops: number; finished: boolean }[] = [];
window.MediaRecorder = class extends NativeRecorder {
  constructor(stream: MediaStream, options?: MediaRecorderOptions) {
    super(stream, options);
    const trace = { recorder: this as MediaRecorder, chunks: [] as Blob[], starts: 0, stops: 0, finished: false };
    recorders.push(trace);
    this.addEventListener("start", () => trace.starts++);
    this.addEventListener("dataavailable", e => { if (e.data.size) trace.chunks.push(e.data); });
    this.addEventListener("stop", () => { trace.stops++; trace.finished = true; });
  }
};
const NativeWorker = window.Worker;
let workerDelay = 0;
const workers: { url: string; terminated: boolean; posts: number }[] = [];
window.Worker = class extends NativeWorker {
  private deferred: number | null = null;
  private trace: typeof workers[number];
  constructor(url: string | URL, options?: WorkerOptions) {
    super(url, options); this.trace = { url: String(url), terminated: false, posts: 0 }; workers.push(this.trace);
  }
  postMessage(message: unknown, transferOrOptions?: Transferable[] | StructuredSerializeOptions) {
    this.trace.posts++;
    const send = () => { this.deferred = null; if (!this.trace.terminated) super.postMessage(message, transferOrOptions as StructuredSerializeOptions); };
    if (workerDelay) this.deferred = window.setTimeout(send, workerDelay); else send();
  }
  terminate() { this.trace.terminated = true; if (this.deferred !== null) clearTimeout(this.deferred); super.terminate(); }
};
const downloads: { filename: string; bytes: ArrayBuffer }[] = [];
const nativeClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (this.download && this.href.startsWith("blob:")) {
    const filename = this.download; void fetch(this.href).then(r => r.arrayBuffer()).then(bytes => downloads.push({ filename, bytes })); return;
  }
  nativeClick.call(this);
};
let root: Root | null = null, active = true, returns = 0;
function render() { root?.render(<TimbreWorkspace embedded active={active} onReturnToScore={() => { returns++; active = false; render(); }} />); }
function mount() { root?.unmount(); root = createRoot(host); active = true; render(); }
const hashBlob = async (blob: Blob) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, "0")).join("");
function makeWav(amplitude = .25, seconds = 2, frequency = 740) {
  const rate = 48000, count = Math.round(rate * seconds), raw = new ArrayBuffer(44 + count * 2), view = new DataView(raw);
  const word = (offset: number, text: string) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  word(0, "RIFF"); view.setUint32(4, raw.byteLength - 8, true); word(8, "WAVE"); word(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); word(36, "data"); view.setUint32(40, count * 2, true);
  for (let i = 0; i < count; i++) view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, amplitude * Math.sin(2 * Math.PI * frequency * i / rate))) * 32767), true);
  return new File([raw], `synthetic-${amplitude}-${seconds}s.wav`, { type: "audio/wav" });
}
Object.assign(window, { timbreMicQa: {
  mount, unmount: () => { root?.unmount(); root = null; }, setActive: (value: boolean) => { active = value; render(); },
  contexts, gains, requests, producers, recorders, workers, downloads, history, hashBlob, makeWav, liveSamples, liveStates,
  setMode: (value: typeof mode) => { mode = value; },
  setSignal: (value: Partial<Signal>) => { signal = { ...signal, ...value }; for (const p of producers) if (p.context.state !== "closed") { p.oscillator.frequency.value = signal.frequency; p.oscillator.type = signal.waveform; p.gain.gain.value = signal.amplitude; } },
  setWorkerDelay: (milliseconds: number) => { workerDelay = milliseconds; },
  resolvePending: async (index: number) => { const p = pending[index]; if (!p || p.resolved) throw Error("Unknown pending request"); p.resolved = true; p.resolve(await makeStream()); },
  endLastTrack: () => { for (const t of producers.at(-1)?.stream.getTracks() ?? []) { t.stop(); t.dispatchEvent(new Event("ended")); } },
  snapshot: () => ({ returns, requests, pending: pending.map(p => p.resolved), contexts: contexts.map(c => c.state), producers: producers.map(p => ({ state: p.context.state, stops: p.stops, tracks: p.stream.getTracks().map(t => t.readyState) })), recorders: recorders.map(r => ({ state: r.recorder.state, mime: r.recorder.mimeType, chunks: r.chunks.length, bytes: r.chunks.reduce((s, b) => s + b.size, 0), starts: r.starts, stops: r.stops, finished: r.finished })), workers }),
} });
mount();
