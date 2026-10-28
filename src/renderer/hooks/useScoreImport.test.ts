import { beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("react", () => ({ useEffect: vi.fn() }));
vi.mock("../stores/sessionStore", () => ({
  useSessionStore: Object.assign(() => harness.state, { getState: () => harness.state }),
}));
vi.mock("../utils/i18n", () => ({ t: (key: string) => key }));
import { useScoreImport } from "./useScoreImport";

describe("score import commit boundary", () => {
  beforeEach(() => {
    harness.state = { sourcePath: "old.musicxml", sourceMusicXML: "old-xml", arrangement: "old-arrangement", mode: "arrange", activeTabId: "tab", tabs: [{}] };
    for (const [setter, field] of Object.entries({ setSourcePath: "sourcePath", setSourceMusicXML: "sourceMusicXML", setTargetMusicXML: "targetMusicXML", setAnalysis: "analysis", setArrangement: "arrangement", setError: "error", setMode: "mode", setSourceSlice: "sourceSlice" })) {
      harness.state[setter] = vi.fn((value: unknown) => { harness.state[field] = value; });
    }
    harness.state.setLoading = vi.fn();
    harness.state.snapshotToTab = vi.fn();
    harness.state.newTab = vi.fn();
    harness.state.setArrangementIssues = vi.fn();
    harness.state.setHistoryFlags = vi.fn();
  });
  function setup(result: unknown) {
    const toMusicXML = vi.fn().mockResolvedValue(result);
    vi.stubGlobal("window", { scoreArranger: { engine: { scoreInfo: vi.fn().mockResolvedValue({ ok: true, data: { measure_count: 8 } }), toMusicXML } } });
    // biome-ignore lint/correctness/useHookAtTopLevel: React effects and the store hook are mocked for this async import boundary test.
    return { ...useScoreImport({ amtEngine: "none", setOmrPdfPath: vi.fn() }), toMusicXML };
  }
  it("preserves existing source and arrangement on invalid file", async () => {
    await setup({ ok: false, error: "invalid XML" }).importPath("invalid.musicxml");
    expect(harness.state.sourcePath).toBe("old.musicxml");
    expect(harness.state.sourceMusicXML).toBe("old-xml");
    expect(harness.state.arrangement).toBe("old-arrangement");
    expect(harness.state.mode).toBe("arrange");
    expect(harness.state.error).toBe("invalid XML");
    expect(harness.state.snapshotToTab).not.toHaveBeenCalled();
  });
  it("does not turn an empty project into a ready score on failure", async () => {
    harness.state.sourcePath = null; harness.state.sourceMusicXML = null;
    await setup({ ok: false }).finishImportFromScorePath("invalid.musicxml");
    expect(harness.state.sourcePath).toBeNull();
    expect(harness.state.sourceMusicXML).toBeNull();
  });
  it("commits a successful retry and clears derived output from the old source", async () => {
    const api = setup({ ok: false, error: "bad" });
    await api.finishImportFromScorePath("invalid.musicxml");
    api.toMusicXML.mockResolvedValue({ ok: true, data: "new-xml" });
    await api.finishImportFromScorePath("new.musicxml");
    expect(harness.state.sourcePath).toBe("new.musicxml");
    expect(harness.state.sourceMusicXML).toBe("new-xml");
    expect(harness.state.arrangement).toBeNull();
    expect(harness.state.targetMusicXML).toBeNull();
    expect(harness.state.error).toBeNull();
    expect(harness.state.mode).toBe("setup");
    expect(harness.state.snapshotToTab).toHaveBeenCalledTimes(1);
  });
  it("preserves the current score on a rejected conversion", async () => {
    const api = setup(null); api.toMusicXML.mockRejectedValue(new Error("read failed"));
    await api.finishImportFromScorePath("missing.musicxml");
    expect(harness.state.sourcePath).toBe("old.musicxml");
    expect(harness.state.error).toBe("read failed");
  });
});
