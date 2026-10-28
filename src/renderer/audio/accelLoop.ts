import * as Tone from "tone";
import type { Midi } from "@tonejs/midi";
import { MetronomeVoice, type MetronomeSoundId } from "../utils/metronomeSounds";
import type { InstrumentRouter } from "./playbackSupport";

export interface AccelLoopOptions {
  midi: Midi;
  sourceSecondsRef?: {current:(seconds:number)=>number};
  router: InstrumentRouter;
  /** 未縮放的各小節起始秒 (computeMeasureStarts 的結果) */
  unstretched: number[];
  loopStart: number;
  loopEnd: number;
  /** 曲首 tempo */
  bpm: number;
  playbackRate: number;
  loopAccelStep: number;
  loopAccelMax: number;
  beatGrid: { time: number; accent: boolean }[];
  metroSoundId: MetronomeSoundId;
  trackPlayable: (trackIdx: number) => boolean;
  velGain: (trackIdx: number) => number;
  measureNumberOffsetRef: { current: number };
  measureStartsRef: { current: number[] };
  metronomeEnabledRef: { current: boolean };
  metronomeVoiceRef: { current: MetronomeVoice | null };
  scheduledIdsRef: { current: number[] };
  totalDurationRef: { current: number };
  accelActiveRef: { current: boolean };
  drillRunRef: { current: { passes: number; bpmReached: number } | null };
}

/**
 * 選段漸進加速: 每圈用 per-pass restart (Transport pause→cancel→position 0→
 * 重排→start) 逐圈換速度; 走 measureNumberOffset 讓游標顯示真實小節號。
 * 呼叫後立即排第一圈, 之後由 accelActiveRef 控制是否續圈。
 */
export function startAccelLoop({
  midi, router, unstretched, loopStart, loopEnd, bpm, playbackRate,
  loopAccelStep, loopAccelMax, beatGrid, metroSoundId, trackPlayable, velGain,
  measureNumberOffsetRef, measureStartsRef, metronomeEnabledRef,
  metronomeVoiceRef, scheduledIdsRef, totalDurationRef, accelActiveRef,
  drillRunRef, sourceSecondsRef,
}: AccelLoopOptions): void {
  const sIdx = Math.max(0, loopStart - 1);
  const regionStartSec = unstretched[sIdx] ?? 0;
  let maxNoteEnd = 0;
  for (const tr of midi.tracks) {
    for (const n of tr.notes) {
      const e = n.time + n.duration;
      if (e > maxNoteEnd) maxNoteEnd = e;
    }
  }
  const regionEndSec = unstretched[loopEnd] ?? maxNoteEnd;
  const regionStarts = unstretched.slice(sIdx, loopEnd);
  measureNumberOffsetRef.current = sIdx;

  if (metronomeEnabledRef.current && !metronomeVoiceRef.current) {
    metronomeVoiceRef.current = new MetronomeVoice(-10);
  }

  const baseBpm = bpm;
  // 起始速度 = 目前練習速度 (♩=BPM 選擇器), 逐圈加速到上限 (慢→快經典練法)
  let curBpm = Math.max(20, Math.round(baseBpm * playbackRate));
  const step = Math.max(1, loopAccelStep);
  const maxBpm = Math.max(curBpm, loopAccelMax);

  const playPass = () => {
    const st = baseBpm / curBpm;
    if(sourceSecondsRef)sourceSecondsRef.current=seconds=>regionStartSec+seconds/st; // = 1 / rate
    Tone.Transport.pause();
    Tone.Transport.cancel(0);
    scheduledIdsRef.current = [];
    Tone.Transport.position = 0;
    measureStartsRef.current = regionStarts.map(
      (s) => (s - regionStartSec) * st,
    );
    let last = 0;
    midi.tracks.forEach((track, ti) => {
      if (!trackPlayable(ti)) return;
      const gain = velGain(ti);
      const instrument = router.get(router.routeTrack(ti, track.name));
      for (const note of track.notes) {
        if (note.time < regionStartSec || note.time >= regionEndSec) {
          continue;
        }
        const nt = (note.time - regionStartSec) * st;
        const nd = note.duration * st;
        const vel = Math.min(1, note.velocity * gain);
        const id = Tone.Transport.schedule((time) => {
          instrument.triggerAttackRelease(note.name, nd, time, vel);
        }, nt);
        scheduledIdsRef.current.push(id);
        if (nt + nd > last) last = nt + nd;
      }
    });
    totalDurationRef.current = last;
    const voice = metronomeVoiceRef.current;
    if (metronomeEnabledRef.current && voice) {
      for (const beat of beatGrid) {
        if (beat.time < regionStartSec || beat.time >= regionEndSec) {
          continue;
        }
        const t = (beat.time - regionStartSec) * st;
        const accent = beat.accent;
        const id = Tone.Transport.schedule((time) => {
          voice.fire(metroSoundId, accent ? "accent" : "normal", time);
        }, t);
        scheduledIdsRef.current.push(id);
      }
    }
    // 一圈結束 → 加速後重排 (到 max 維持)。restart 移出 audio callback。
    const endId = Tone.Transport.scheduleOnce(() => {
      if (!accelActiveRef.current) return;
      // 0.1.68 C4: 完成一圈 → 計數 + 記錄實際彈過的最快速度 (增速前)
      const run = drillRunRef.current;
      if (run) {
        run.passes += 1;
        run.bpmReached = Math.max(run.bpmReached, curBpm);
      }
      if (curBpm < maxBpm) curBpm = Math.min(maxBpm, curBpm + step);
      window.setTimeout(() => {
        if (accelActiveRef.current) playPass();
      }, 0);
    }, last + 0.2);
    scheduledIdsRef.current.push(endId);
    Tone.Transport.start("+0.05");
  };

  accelActiveRef.current = true;
  playPass();
}
