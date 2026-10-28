import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { Workbench } from "../../src/renderer/workbench/Workbench";
import { AccompanimentWorkspace } from "../../src/renderer/accompaniment/AccompanimentWorkspace";
import { AccompanimentAudio } from "../../src/renderer/accompaniment/audio";
import { DEMO_MUSIC_XML } from "../../src/renderer/accompaniment/demo";
import { compileAccompaniment, listScoreParts } from "../../src/renderer/accompaniment/score";
import { useSessionStore } from "../../src/renderer/stores/sessionStore";
import { PlaybackControls } from "../../src/renderer/components/PlaybackControls";
import { setUseSamples, setPhysicalStrings } from "../../src/renderer/stores/playbackPrefsStore";
import * as Tone from "tone";
import { Midi } from "@tonejs/midi";
import { MeasureEditor } from "../../src/renderer/components/MeasureEditor";
import { setLocale } from "../../src/renderer/utils/i18n";

// This file is a test entry point, never imported by the production app.
const host = document.getElementById("root")!;
let root: Root | null = null;
let microphoneMode: "deny" | "pending" = "deny";
let pendingMic: ((stream: MediaStream) => void) | null = null;
let microphoneCalls = 0;
let lateStreamStops = 0;
const audioEvents: { method: string; args: unknown[]; time: number; audioTime: number }[] = [];
const downloads: { name: string; text: string }[] = [];
const engineCalls: { method: string; args: unknown[] }[] = [];
const contexts: AudioContext[] = [];
const capturedFrames: { sequence: number; availableTime: number; receiveTime: number; firstSample: number; discontinuity?: boolean; sourceGap?: unknown }[] = [];
const deliveredFrames: { sequence: number; availableTime: number; receiveTime: number; firstSample: number; sampleRate: number; discontinuity?: boolean; sourceGap?: unknown }[] = [];
const NativeAudioContext = window.AudioContext;
window.AudioContext = class extends NativeAudioContext {
  constructor(options?: AudioContextOptions) { super(options); contexts.push(this); }
};
const NativeAudioWorkletNode = window.AudioWorkletNode;
window.AudioWorkletNode = class extends NativeAudioWorkletNode {
  constructor(context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
    super(context, name, options);
    if (name === "score-accompaniment-capture") this.port.addEventListener("message", ({ data }) => {
      if (capturedFrames.length < 10000) capturedFrames.push({ sequence: data.sequence, availableTime: data.availableTime, receiveTime: context.currentTime, firstSample: data.firstSample, discontinuity: data.discontinuity, sourceGap: data.sourceGap });
    });
  }
};

class MidiTarget extends EventTarget {
  callbacks = new Map<string, Set<EventListenerOrEventListenerObject>>();
  override addEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean) {
    if (callback) { const set = this.callbacks.get(type) ?? new Set(); set.add(callback); this.callbacks.set(type, set); }
    super.addEventListener(type, callback, options);
  }
  override removeEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: EventListenerOptions | boolean) {
    if (callback) this.callbacks.get(type)?.delete(callback);
    super.removeEventListener(type, callback, options);
  }
  get listenerCount() { return [...this.callbacks.values()].reduce((sum, set) => sum + set.size, 0); }
}
let midiMode: "deny" | "pending" | "ready" = "deny";
let pendingMidi: ((access: MIDIAccess) => void) | null = null;
const midiCalls: unknown[] = [];
const midiAccesses: { access: MidiTarget; port: MidiTarget & { closeCount: number } }[] = [];
function makeMidiAccess(): MIDIAccess {
  const port = Object.assign(new MidiTarget(), { id: "qa-midi", name: "QA MIDI", type: "input", state: "connected", connection: "closed", closeCount: 0,
    open: async function () { this.connection = "open"; return this; },
    close: async function () { this.connection = "closed"; this.closeCount++; return this; } });
  const access = Object.assign(new MidiTarget(), { inputs: new Map([[port.id, port]]), outputs: new Map(), sysexEnabled: false });
  midiAccesses.push({ access, port }); return access as unknown as MIDIAccess;
}
Object.defineProperty(navigator, "requestMIDIAccess", { configurable: true, value: async (options: unknown) => {
  midiCalls.push(options);
  if (midiMode === "pending") return await new Promise<MIDIAccess>(resolve => { pendingMidi = resolve; });
  if (midiMode === "deny") throw new DOMException("QA MIDI refused", "NotAllowedError");
  return makeMidiAccess();
} });

Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
  configurable: true,
  value: async () => {
    microphoneCalls++;
    if (microphoneMode === "pending") {
      return await new Promise<MediaStream>((resolve) => { pendingMic = resolve; });
    }
    throw new DOMException("QA：裝置權限已拒絕，未存取真實麥克風", "NotAllowedError");
  },
});

// Observe calls to real production audio code. Do not replace its implementation.
for (const method of ["open", "schedule", "cancel", "cancelAll", "startMic", "stopMic", "startFile", "stopInput", "dispose"]) {
  const proto = AccompanimentAudio.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const original = proto[method];
  if (typeof original !== "function") continue;
  proto[method] = function (...args: unknown[]) {
    const observedArgs = method === "schedule" || method === "cancel" ? args
      : method === "startFile" ? [{ startAt: (args[2] as { startAt?: number })?.startAt, offsetSeconds: (args[2] as { offsetSeconds?: number })?.offsetSeconds }] : [];
    audioEvents.push({ method, args: observedArgs, time: performance.now(), audioTime: (this as unknown as AccompanimentAudio).now });
    const callbackIndex = method === "startFile" ? 1 : method === "startMic" ? 0 : -1;
    if (callbackIndex >= 0 && typeof args[callbackIndex] === "function") {
      const callback = args[callbackIndex] as (frame: Record<string, number> & { discontinuity?: boolean; sourceGap?: unknown }) => void;
      args[callbackIndex] = (frame: Record<string, number> & { discontinuity?: boolean; sourceGap?: unknown }) => {
        if (deliveredFrames.length < 10000) deliveredFrames.push({ sequence: frame.sequence, availableTime: frame.availableTime, receiveTime: (this as unknown as AccompanimentAudio).now, firstSample: frame.firstSample, sampleRate: frame.sampleRate, discontinuity: frame.discontinuity, sourceGap: frame.sourceGap });
        return callback(frame);
      };
    }
    return original.apply(this, args);
  };
}

const originalAnchorClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (this.download && this.href.startsWith("blob:")) {
    const name = this.download;
    void fetch(this.href).then((r) => r.text()).then((text) => downloads.push({ name, text }));
    return;
  }
  originalAnchorClick.call(this);
};

(window as unknown as { scoreArranger: unknown }).scoreArranger = {
  engine: new Proxy({}, {
    get: (_target, method) => async (...args: unknown[]) => {
      engineCalls.push({ method: String(method), args });
      if (method === "toMusicXML") return { ok: true, data: DEMO_MUSIC_XML };
      if (method === "listMeasureEvents") return { ok: true, data: { events: [] } };
      if (method === "toSourceMidi") {
        const midi = new Midi(); midi.header.setTempo(100);
        const track = midi.addTrack(); track.name = "Piano";
        track.addNote({ midi: 60, time: 0, duration: 6, velocity: .6 });
        return { ok: true, data: { midi_base64: btoa(String.fromCharCode(...midi.toArray())) } };
      }
      if (method === "scoreClock") return { ok: false, error: "QA 不啟動其他播放器" };
      return { ok: true, data: null };
    },
  }),
  onExternalEditorChanged: () => () => {},
  onUpdateState: () => () => {},
  getSampleRoot: async () => null,
};

function mount(kind: "workspace" | "workbench" | "legacy" | "editor" = "workspace") {
  root?.unmount();
  root = createRoot(host);
  root.render(kind === "editor" ? <MeasureEditor measure={null} onClose={() => setEditorMeasure(null)} /> : kind === "legacy"
    ? <Workbench><div data-testid="legacy-player"><PlaybackControls side="source" compact /></div></Workbench>
    : kind === "workbench"
    ? <Workbench><div data-testid="original-score-workspace">原有樂譜工作區</div></Workbench>
    : <AccompanimentWorkspace active onReturnToScore={() => mount("workbench")} />);
}
function setEditorMeasure(measure: number | null) {
  root?.render(<MeasureEditor measure={measure} onClose={() => setEditorMeasure(null)} />);
}

let legacyMeter: Tone.Meter | null = null;
function startLegacyMeter() {
  setUseSamples(false); setPhysicalStrings(false);
  legacyMeter?.dispose(); legacyMeter = new Tone.Meter({ normalRange: true, smoothing: 0 });
  Tone.getDestination().connect(legacyMeter);
}

function resolveLateMic() {
  const stream = { getTracks: () => [{ stop: () => { lateStreamStops++; } }] } as unknown as MediaStream;
  const resolve = pendingMic;
  pendingMic = null;
  if (!resolve) throw new Error("沒有等待中的裝置請求");
  resolve(stream);
}

async function makeWav(seconds = 8): Promise<File> {
  const parts = listScoreParts(DEMO_MUSIC_XML);
  const score = compileAccompaniment(DEMO_MUSIC_XML, parts[0].id, parts[1].id);
  const rate = 48000;
  const samples = new Float32Array(Math.round(seconds * rate));
  for (const note of score.solo) {
    const start = Math.round(note.quarter * 60 / score.bpm * rate);
    const end = Math.min(samples.length, Math.round((note.quarter + note.duration) * 60 / score.bpm * rate));
    if (!note.pitches.length || start >= samples.length) continue;
    for (let i = start; i < end; i++) {
      const t = (i - start) / rate;
      const envelope = Math.min(1, t / .008, (end - i) / (rate * .012));
      const hz = 440 * 2 ** ((note.pitches[0] - 69) / 12);
      samples[i] = .18 * envelope * (Math.sin(2 * Math.PI * hz * t) + .25 * Math.sin(4 * Math.PI * hz * t));
    }
  }
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const d = new DataView(bytes);
  const text = (offset: number, value: string) => [...value].forEach((c, i) => d.setUint8(offset + i, c.charCodeAt(0)));
  text(0, "RIFF"); d.setUint32(4, bytes.byteLength - 8, true); text(8, "WAVE"); text(12, "fmt ");
  d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
  text(36, "data"); d.setUint32(40, samples.length * 2, true);
  samples.forEach((value, i) => d.setInt16(44 + 2 * i, Math.round(value * 32767), true));
  return new File([bytes], "qa-synthetic-violin.wav", { type: "audio/wav" });
}

Object.assign(window, { accompanimentQa: {
  mount, makeWav, resolveLateMic, audioEvents, downloads, engineCalls, contexts, capturedFrames, deliveredFrames, DEMO_MUSIC_XML, useSessionStore,
  startLegacyMeter, legacyState: () => ({ transport: Tone.getTransport().state, level: legacyMeter?.getValue(), active: useSessionStore.getState().activePlaybackSide }),
  setEditorMeasure, setLocale, setMidiMode: (mode: typeof midiMode) => { midiMode = mode; },
  resolveLateMidi: () => { const resolve = pendingMidi; pendingMidi = null; if (!resolve) throw Error("No pending mock MIDI request"); resolve(makeMidiAccess()); },
  midi: () => ({ calls: midiCalls, pending: Boolean(pendingMidi), accesses: midiAccesses.map(({access,port}) => ({ accessListeners: access.listenerCount, portListeners: port.listenerCount, portCloses: port.closeCount })) }),
  stopLegacyMeter: () => { if (legacyMeter) { Tone.getDestination().disconnect(legacyMeter); legacyMeter.dispose(); legacyMeter = null; } },
  microphone: () => ({ calls: microphoneCalls, lateStreamStops, pending: pendingMic !== null }),
  setMicrophoneMode: (mode: typeof microphoneMode) => { microphoneMode = mode; },
  clearAudioEvents: () => { audioEvents.length = 0; capturedFrames.length = 0; deliveredFrames.length = 0; },
  unmount: () => { root?.unmount(); root = null; },
} });
mount();
