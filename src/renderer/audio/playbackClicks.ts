import * as Tone from "tone";
import type { Midi } from "@tonejs/midi";
import type { VoiceEnv } from "../components/VuMeters";
import { MetronomeVoice, type MetronomeSoundId } from "../utils/metronomeSounds";

/** 每 0.04 秒一格的 per-track peak velocity 表 (VU 表 rAF 只查表, 不重算)。
 *  時間用「排程後的真實秒」= note.time*stretch+countInOffset。 */
export function bakeVoiceEnvelope(
  midi: Midi, stretch: number, countInOffset: number, lastTime: number,
): VoiceEnv {
  const step = 0.04;
  const buckets = Math.max(1, Math.ceil(lastTime / step) + 2);
  const env = new Map<number, Float32Array>();
  midi.tracks.forEach((track, ti) => {
    const arr = new Float32Array(buckets);
    for (const note of track.notes) {
      const s = note.time * stretch + countInOffset;
      const e = s + note.duration * stretch;
      const b0 = Math.max(0, Math.floor(s / step));
      const b1 = Math.min(buckets - 1, Math.ceil(e / step));
      for (let b = b0; b <= b1; b++) {
        if (note.velocity > arr[b]) arr[b] = note.velocity;
      }
    }
    env.set(ti, arr);
  });
  return { step, env };
}

export interface MetronomeClickOptions {
  metroSoundId: MetronomeSoundId;
  metronomeEnabled: boolean;
  voiceRef: { current: MetronomeVoice | null };
  scheduledIdsRef: { current: number[] };
  countInBeats: number;
  countInOffset: number;
  firstNumer: number;
  beatSec: number;
  beatGrid: { time: number; accent: boolean }[];
  stretch: number;
}

/**
 * 節拍器點擊 — count-in 預備拍 + 播放中逐拍。都走 Transport.schedule
 * (絕對時間), loop 回跳時自動重新觸發; Transport.cancel(0) 一起清掉。
 */
export function scheduleMetronomeClicks({
  metroSoundId, metronomeEnabled, voiceRef, scheduledIdsRef, countInBeats,
  countInOffset, firstNumer, beatSec, beatGrid, stretch,
}: MetronomeClickOptions): void {
  const needClicks = countInOffset > 0 || metronomeEnabled;
  if (needClicks) {
    if (!voiceRef.current) {
      voiceRef.current = new MetronomeVoice(-10);
    }
    const voice = voiceRef.current;
    // D3 count-in: 音樂前的空拍 (k*beatSec), 每小節第 1 拍重音
    for (let k = 0; k < countInBeats; k++) {
      const accent = k % firstNumer === 0;
      const id = Tone.Transport.schedule((time) => {
        voice.fire(metroSoundId, accent ? "accent" : "normal", time);
      }, k * beatSec);
      scheduledIdsRef.current.push(id);
    }
    // F2: 播放中逐拍 — beatGrid 跟隨曲中變速/變拍, 強拍重音
    if (metronomeEnabled) {
      for (const beat of beatGrid) {
        const t = beat.time * stretch + countInOffset;
        const accent = beat.accent;
        const id = Tone.Transport.schedule((time) => {
          voice.fire(metroSoundId, accent ? "accent" : "normal", time);
        }, t);
        scheduledIdsRef.current.push(id);
      }
    }
  }

}
