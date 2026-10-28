export const ACCOMPANIMENT_HISTORY_KEY = "score-arranger.accompaniment.v1";
export interface RehearsalRecord {
  tuningHz?: number;
  id: string; createdAt: string; title: string; mode: string; bpm: number;
  startQuarter: number; endQuarter: number; frames: number; played: number;
  reason: string; emittedSound: boolean;
}
export function readRehearsals(storage: Pick<Storage, "getItem">): RehearsalRecord[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(ACCOMPANIMENT_HISTORY_KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((r): r is RehearsalRecord => r &&
      ["id", "createdAt", "title", "mode", "reason"].every(k => typeof r[k] === "string") &&
      ["bpm", "startQuarter", "endQuarter", "frames", "played"].every(k => Number.isFinite(r[k])) &&
      typeof r.emittedSound === "boolean").slice(0, 20);
  } catch { return []; }
}
export function saveRehearsal(storage: Pick<Storage, "getItem" | "setItem">, record: RehearsalRecord): RehearsalRecord[] {
  const records = [record, ...readRehearsals(storage).filter(r => r.id !== record.id)].slice(0, 20);
  storage.setItem(ACCOMPANIMENT_HISTORY_KEY, JSON.stringify(records));
  return records;
}
