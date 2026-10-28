import { describe, expect, it } from "vitest";
import { ensembleFromPlayers, restoreEnsembleChoice } from "./ensembleChoice";
import { useSessionStore } from "../stores/sessionStore";

const player = (instrument: string, staves = 1, id = instrument) => ({
  player_id: id, display_name: "任意名稱", primary_instrument: instrument, staves,
});
describe("project ensemble selection", () => {
  it("restores legacy quartet by actual instrumentation, independent of names and order", () => {
    expect(ensembleFromPlayers([player("cello"), player("violin", 1, "v2"), player("viola"), player("violin")]).target).toBe("string_quartet");
  });
  it("does not confuse a missing viola, different staff count, or custom instrumentation with a quartet", () => {
    for (const players of [[player("violin"), player("violin"), player("cello")], [player("piano", 1)], [player("flute"), player("viola")]]) {
      const result = ensembleFromPlayers(players);
      expect(result.target).toBe("__custom__");
      expect(result.players?.map((p) => p.instrument_id)).toEqual(players.map((p) => p.primary_instrument));
    }
  });
  it("handles older and corrupt stored settings without invalid preset ids", () => {
    for (const input of [undefined, null, {}, { target: "unknown" }, { target: "__custom__", players: [null] }]) {
      expect(restoreEnsembleChoice(input)).toEqual({ target: "violin_piano", players: null });
    }
  });
  it("preserves independent choices across new tabs, return, snapshot and close", () => {
    const s = useSessionStore;
    s.setState({ tabs: [], activeTabId: null });
    const first = s.getState().newTab();
    s.getState().setEnsembleChoice({ target: "string_quartet", players: null });
    const second = s.getState().newTab();
    expect(s.getState().ensembleChoice.target).toBe("violin_piano");
    s.getState().setEnsembleChoice({ target: "piano_solo", players: null });
    s.getState().switchTab(first);
    expect(s.getState().ensembleChoice.target).toBe("string_quartet");
    s.getState().snapshotToTab();
    const stored = JSON.parse(JSON.stringify(s.getState().tabs.find((t) => t.id === first)?.ensembleChoice));
    expect(restoreEnsembleChoice(stored).target).toBe("string_quartet");
    s.getState().switchTab(second);
    expect(s.getState().ensembleChoice.target).toBe("piano_solo");
    s.getState().closeTab(second);
    expect(s.getState().ensembleChoice.target).toBe("string_quartet");
  });
  it("keeps custom players with their project, without changing an existing result on draft choice", () => {
    const s = useSessionStore;
    const choice = ensembleFromPlayers([player("flute"), player("viola")]);
    s.getState().setEnsembleChoice(choice);
    s.getState().snapshotToTab();
    const id = s.getState().activeTabId!;
    s.getState().newTab(); s.getState().switchTab(id);
    expect(s.getState().ensembleChoice).toEqual(choice);
    const before = s.getState().arrangement;
    s.getState().setEnsembleChoice({ target: "cello_piano", players: null });
    expect(s.getState().arrangement).toBe(before);
  });
});
