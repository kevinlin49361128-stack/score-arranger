import { pitchHz } from "./analysis";
import type { TimbreLiveSample } from "./liveMicrophone";
export function tuning(sample: TimbreLiveSample | null, live: boolean, target = "auto", a4 = 440) {
 const unknown = { pitch: "—", cents: null as number | null, direction: "waiting", message: live ? "請拉清楚的單一空弦" : "啟用麥克風後開始調音" };
 if (!live || !sample || sample.silent || sample.clipped || !Number.isFinite(sample.hz) || !sample.hz || !Number.isFinite(sample.clarity) || sample.clarity < .9 || sample.rmsDbfs === null || sample.rmsDbfs < -50) return unknown;
 const pitches = target === "auto" ? ["G3", "D4", "A4", "E5"] : [target];
 let nearest: { pitch: string; cents: number } | null = null;
 for (const pitch of pitches) {
  try { const cents = 1200 * Math.log2(sample.hz / pitchHz(pitch, a4)); if (Number.isFinite(cents) && (!nearest || Math.abs(cents) < Math.abs(nearest.cents))) nearest = { pitch, cents }; } catch { /* Invalid manual labels never produce tuning advice. */ }
 }
 if (!nearest || Math.abs(nearest.cents) > 150) return { ...unknown, message: "音高離目標較遠，請核對空弦／八度與調音目標" };
 const direction = Math.abs(nearest.cents) <= 5 ? "center" : nearest.cents < 0 ? "up" : "down";
 return { ...nearest, direction, message: direction === "center" ? "✓ 已對準" : direction === "up" ? "↑ 偏低，請調高音高" : "↓ 偏高，請調低音高" };
}
