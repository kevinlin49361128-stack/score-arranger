import type { PlayerInfo } from "../../shared/types";

export interface EnsemblePlayer {
  player_id: string;
  display_name: string;
  instrument_id: string;
  staves: number;
}
export interface EnsembleChoice {
  target: string;
  players: EnsemblePlayer[] | null;
}

// Exact instrumentation and staff counts of engine/core/arrangement_model.py.
// Legacy projects contain players, not a preset id. Never infer from the title.
const presets: Record<string, string[]> = {
  violin_piano: ["violin:1", "piano:2"],
  viola_piano: ["viola:1", "piano:2"],
  cello_solo: ["cello:1"],
  cello_piano: ["cello:1", "piano:2"],
  string_quartet: ["violin:1", "violin:1", "viola:1", "cello:1"],
  string_quintet: ["violin:1", "violin:1", "viola:1", "cello:1", "double_bass:1"],
  piano_solo: ["piano:2"],
  harpsichord_solo: ["harpsichord:2"],
  violin_harpsichord: ["violin:1", "harpsichord:2"],
  baroque_trio_sonata: ["violin:1", "violin:1", "cello:1", "harpsichord:2"],
  woodwind_quintet: ["flute:1", "oboe:1", "clarinet_bb:1", "bassoon:1", "horn_f:1"],
  brass_quintet: ["trumpet_bb:1", "trumpet_bb:1", "horn_f:1", "trombone:1", "tuba:1"],
  guitar_solo: ["guitar:1"], lute_solo: ["lute:1"], harp_solo: ["harp:2"],
  flute_guitar: ["flute:1", "guitar:1"],
};
export const defaultEnsembleChoice = (): EnsembleChoice => ({ target: "violin_piano", players: null });

export function ensembleFromPlayers(players: PlayerInfo[]): EnsembleChoice {
  const signature = players.map((p) => `${p.primary_instrument}:${p.staves}`).sort().join("|");
  const matches = Object.entries(presets).filter(([, parts]) => [...parts].sort().join("|") === signature);
  if (matches.length === 1) return { target: matches[0][0], players: null };
  return { target: "__custom__", players: players.map((p) => ({
    player_id: p.player_id, display_name: p.display_name,
    instrument_id: p.primary_instrument, staves: p.staves,
  })) };
}

export function restoreEnsembleChoice(value: unknown): EnsembleChoice {
  if (!value || typeof value !== "object") return defaultEnsembleChoice();
  const v = value as EnsembleChoice;
  if (Object.hasOwn(presets, v.target)) return { target: v.target, players: null };
  if (v.target === "__custom__" && Array.isArray(v.players) && v.players.length > 0 &&
    v.players.every((p) => p && typeof p.player_id === "string" && typeof p.display_name === "string" &&
      typeof p.instrument_id === "string" && Number.isInteger(p.staves) && p.staves > 0)) {
    return { target: v.target, players: v.players.map((p) => ({ ...p })) };
  }
  return defaultEnsembleChoice();
}
