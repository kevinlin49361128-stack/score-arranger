import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  nodes: [] as Array<{ kind: string; disposed: boolean; connections: unknown[]; dispose: () => void; gain: { value: number }; loaded: boolean; finish: () => void }>,
  reverbReady: null as Promise<void> | null,
  workletReady: null as Promise<void> | null,
  coreAuto: true,
  vscoAuto: true,
}));

vi.mock("react", () => ({ useRef: <T>(current: T) => ({ current }) }));
vi.mock("tone", () => {
  class Node {
    disposed = false;
    connections: unknown[] = [];
    gain = { value: 1 };
    volume = { value: 0 };
    loaded = false;
    ready = Promise.resolve();
    finish = () => {};
    constructor(readonly kind: string) { fake.nodes.push(this); }
    connect(destination: unknown) {
      if (this.disposed) throw Error("cannot reconnect disposed node");
      this.connections.push(destination); return this;
    }
    toDestination() { return this.connect("destination"); }
    disconnect() { this.connections = []; return this; }
    dispose() { this.disposed = true; this.disconnect(); return this; }
  }
  class Gain extends Node { constructor(value: number) { super("gain"); this.gain.value = value; } }
  class Reverb extends Node { constructor() { super("reverb"); this.ready = fake.reverbReady ?? Promise.resolve(); } }
  class Sampler extends Node {
    constructor(options: { urls: Record<string, string>; onload: () => void }) {
      const core = Object.values(options.urls).includes("core");
      super(core ? "core-sampler" : "vsco-sampler");
      this.finish = () => { this.loaded = true; options.onload(); };
      if (core ? fake.coreAuto : fake.vscoAuto) void Promise.resolve().then(this.finish);
    }
  }
  return {
    Gain, Reverb, Sampler, Synth: class {},
    Limiter: class extends Node { constructor() { super("limiter"); } },
    Vibrato: class extends Node { constructor() { super("vibrato"); } },
    Filter: class extends Node { constructor() { super("filter"); } },
    Panner: class extends Node { constructor() { super("panner"); } },
    PolySynth: class extends Node { constructor() { super("synth"); } },
    getContext: () => ({ workletsAreReady: () => fake.workletReady ?? Promise.resolve() }),
  };
});
vi.mock("./playbackSupport", async () => {
  const Tone = await import("tone");
  return { PolyPluckSynth: Tone.PolySynth, setVibratoHumanize: vi.fn() };
});
vi.mock("./bowedStringSynth", async () => {
  const Tone = await import("tone");
  return { PolyBowedString: Tone.PolySynth };
});
vi.mock("./instrumentConfig", () => ({
  SAMPLER_CONFIGS: Object.fromEntries(["piano", "violin", "cello", "flute", "clarinet", "guitar", "harp", "harpsichord"].map(key => [key, { urls: { C4: "core" }, release: 1, volume: 0 }])),
  VSCO_TRIM: { violin: 0, viola: 0, cello: 0 },
  resolveSamplerBase: () => "local-test-only",
}));
vi.mock("../data/vsco2Manifest", () => ({
  VSCO2_MANIFEST: Object.fromEntries(["violin", "viola", "cello"].map(key => [key,
    Object.fromEntries(["sustain", "staccato"].map(artic => [artic, {
      soft: { urls: { C4: "vsco" }, gainDb: 0 }, loud: { urls: { C4: "vsco" }, gainDb: 0 },
    }])),
  ])),
}));

import { useInstrumentEngine } from "./useInstrumentEngine";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(finish => { resolve = finish; });
  return { promise, resolve };
}
async function flush() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
function engine(useSamples = false, physicalStrings = false) {
  // biome-ignore lint/correctness/useHookAtTopLevel: useRef is mocked above to test resource lifetime without a DOM or audio device.
  return useInstrumentEngine({ useSamples, physicalStrings, humanizeRef: { current: false } });
}

beforeEach(() => {
  fake.nodes = []; fake.reverbReady = fake.workletReady = null;
  fake.coreAuto = fake.vscoAuto = true;
  vi.useFakeTimers();
  vi.stubGlobal("window", { setTimeout, scoreArranger: { engine: { samplesLocalRoot: vi.fn(async () => "local") } } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("score audio graph handoff lifecycle", () => {
  it("creates nothing before ensure and shares concurrent initialization", async () => {
    const sound = engine();
    expect(fake.nodes).toHaveLength(0);
    const first = sound.ensureInstruments(), second = sound.ensureInstruments();
    expect(first).toBe(second);
    const router = await first;
    expect(router.get("piano")).toBeTruthy();
    expect(fake.nodes.filter(node => node.kind === "gain")).toHaveLength(1);
    const oldOutput = fake.nodes.find(node => node.kind === "gain")!;
    sound.silenceInstruments();
    expect(oldOutput.gain.value).toBe(0);
    expect(oldOutput.connections).toHaveLength(0);
    expect(fake.nodes.every(node => node.disposed)).toBe(true);
    expect(() => router.get("piano")).toThrow("已取消");
    await sound.ensureInstruments();
    expect(fake.nodes.filter(node => node.kind === "gain")).toHaveLength(2);
    expect(oldOutput.connections).toHaveLength(0);
    sound.disposeInstruments();
  });

  it("cancelled pending reverb cannot resurrect refs or clear a newer ensure", async () => {
    const wait = deferred(); fake.reverbReady = wait.promise;
    const sound = engine();
    const old = sound.ensureInstruments().catch(error => error);
    const oldNodes = [...fake.nodes];
    sound.silenceInstruments();
    expect(oldNodes.every(node => node.disposed)).toBe(true);
    // Stop settles the caller even when the original async IR never resolves.
    expect(String(await old)).toContain("已取消");
    fake.reverbReady = null;
    const next = await sound.ensureInstruments();
    const fresh = next.get("piano");
    const count = fake.nodes.length;
    wait.resolve();
    expect(String(await old)).toContain("已取消");
    expect(fake.nodes).toHaveLength(count);
    expect(next.get("piano")).toBe(fresh);
    expect((fresh as unknown as { disposed: boolean }).disposed).toBe(false);
    sound.disposeInstruments();
  });

  it("cancelled pending core samplers do not replace a successful newer bank", async () => {
    fake.coreAuto = false;
    const sound = engine(true);
    const old = sound.ensureInstruments().catch(error => error);
    await flush();
    const oldSamplers = fake.nodes.filter(node => node.kind === "core-sampler");
    expect(oldSamplers).toHaveLength(8);
    sound.silenceInstruments();
    expect(oldSamplers.every(node => node.disposed)).toBe(true);
    fake.coreAuto = true;
    const next = await sound.ensureInstruments();
    const fresh = next.get("piano");
    for (const sampler of oldSamplers) sampler.finish();
    expect(String(await old)).toContain("已取消");
    expect(next.get("piano")).toBe(fresh);
    expect(sound.sampleLoadFailedRef.current).toBe(false);
    sound.disposeInstruments();
  });

  it("late optional VSCO completion never re-enters the new graph", async () => {
    fake.vscoAuto = false;
    const sound = engine(true);
    await sound.ensureInstruments();
    const oldVsco = fake.nodes.filter(node => node.kind === "vsco-sampler");
    expect(oldVsco).toHaveLength(12);
    sound.silenceInstruments();
    fake.vscoAuto = true;
    await sound.ensureInstruments(); await flush();
    const newBank = sound.vscoBankRef.current.violin;
    expect(newBank).toBeTruthy();
    for (const sampler of oldVsco) sampler.finish();
    await flush();
    expect(sound.vscoBankRef.current.violin).toBe(newBank);
    expect(oldVsco.every(node => node.disposed && !node.connections.length)).toBe(true);
    sound.disposeInstruments();
  });

  it("physical-string worklet readiness is fenced without changing its fallback", async () => {
    const wait = deferred(); fake.workletReady = wait.promise;
    const sound = engine(false, true);
    const old = sound.ensureInstruments().catch(error => error);
    await flush();
    sound.silenceInstruments();
    fake.workletReady = null;
    const next = await sound.ensureInstruments();
    const violin = next.get("violin");
    wait.resolve();
    expect(String(await old)).toContain("已取消");
    expect(next.get("violin")).toBe(violin);
    sound.disposeInstruments();
  });

  it("pending local-root lookup cannot begin sampler loading after handoff", async () => {
    const wait = deferred();
    const root = vi.fn().mockImplementationOnce(() => wait.promise).mockResolvedValue("local");
    vi.stubGlobal("window", { setTimeout, scoreArranger: { engine: { samplesLocalRoot: root } } });
    const sound = engine(true);
    const old = sound.ensureInstruments().catch(error => error);
    await flush();
    expect(root).toHaveBeenCalledTimes(1);
    sound.silenceInstruments();
    expect(String(await old)).toContain("已取消");
    await sound.ensureInstruments();
    const count = fake.nodes.length;
    wait.resolve();
    expect(String(await old)).toContain("已取消");
    expect(fake.nodes).toHaveLength(count);
    sound.disposeInstruments();
  });

  it("failed core samples retain fallback and a new graph can retry samples", async () => {
    fake.coreAuto = false;
    const sound = engine(true), pending = sound.ensureInstruments();
    await flush();
    const samples = fake.nodes.filter(node => node.kind === "core-sampler");
    expect(samples).toHaveLength(8);
    for (const sample of samples) sample.finish();
    samples[0].loaded = false; // An onerror also settles the original sampler.
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const router = await pending;
    expect((router.get("piano") as unknown as { kind: string }).kind).toBe("synth");
    expect(sound.sampleLoadFailedRef.current).toBe(true);
    sound.silenceInstruments();
    expect(sound.sampleLoadFailedRef.current).toBe(false);
    fake.coreAuto = true;
    const next = await sound.ensureInstruments();
    expect((next.get("piano") as unknown as { kind: string }).kind).toBe("core-sampler");
    warning.mockRestore();
    sound.disposeInstruments();
  });
});
