import * as Tone from "tone";
import type { Midi } from "@tonejs/midi";

/**
 * 此刻耳朵聽到的 Transport 秒數。
 * Transport.seconds 取的是 now(), 比實際出聲早一個 lookAhead (預設 0.1 秒);
 * 直接拿來畫播放線, 線會跑在聲音前面。
 */
export function heardTransportSeconds(): number {
  if (Tone.Transport.state !== "started") return Tone.Transport.seconds;
  const raw = Tone.getContext().rawContext as unknown as {
    outputLatency?: number;
    baseLatency?: number;
  };
  const latency = raw.outputLatency || raw.baseLatency || 0;
  const at = Math.max(0, Tone.immediate() - latency);
  return Math.max(0, Tone.Transport.getSecondsAtTime(at));
}

/** 樂譜秒數 (原速) → 四分音符 */
export function quarterAtSourceSeconds(midi: Midi, seconds: number): number {
  return midi.header.secondsToTicks(Math.max(0, seconds)) / midi.header.ppq;
}

/**
 * 四分音符 → Transport 秒數。`sourceSeconds` 是播放端現用的換算
 * (慢速練習、預備拍、選段加速各不相同), 一律是一次式, 取兩點反推即可。
 */
export function transportSecondsAtQuarter(
  midi: Midi,
  quarter: number,
  sourceSeconds: (transportSeconds: number) => number,
): number {
  const target = midi.header.ticksToSeconds(quarter * midi.header.ppq);
  const origin = sourceSeconds(0);
  return (target - origin) / (sourceSeconds(1) - origin);
}

/** 播放用 MIDI 的每個起音點, 單位為四分音符 */
export function midiOnsets(midi: Midi): number[] {
  return midi.tracks.flatMap((track) =>
    track.notes.map((note) => note.ticks / midi.header.ppq));
}
