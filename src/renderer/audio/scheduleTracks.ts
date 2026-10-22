import * as Tone from "tone";
import type { Midi } from "@tonejs/midi";
import { shapePhrasing } from "./expressivity";
import { TUNING_DEFAULT } from "../stores/playbackPrefsStore";
import { type InstrumentRouter, UNISON_DETUNE_CENTS } from "./playbackSupport";

type VscoBank = Record<
  string,
  {
    sustain: { soft: Tone.Sampler; loud: Tone.Sampler };
    staccato?: { soft: Tone.Sampler; loud: Tone.Sampler };
  }
>;

export interface ScheduleTracksOptions {
  midi: Midi;
  router: InstrumentRouter;
  /** 時間軸縮放 (慢速練習 = 1 / rate) */
  stretch: number;
  /** count-in 預備拍造成的整體後移 (秒) */
  countInOffset: number;
  tuningHz: number;
  humanize: boolean;
  physicalStrings: boolean;
  trackPlayable: (trackIdx: number) => boolean;
  velGain: (trackIdx: number) => number;
  vscoBankRef: { current: VscoBank };
  violinFilterRef: { current: Tone.Filter | null };
  celloFilterRef: { current: Tone.Filter | null };
  scheduledIdsRef: { current: number[] };
}

/**
 * 把所有可發聲 track 的音符排進 Tone.Transport (絕對時間), 回傳最後一音結束秒數。
 * 調音基準、同音齊奏微離調、弓弦力度→亮度濾波與 VSCO 力度層切換都在這裡。
 */
export function scheduleTracks({
  midi, router, stretch, countInOffset, tuningHz, humanize, physicalStrings,
  trackPlayable, velGain, vscoBankRef, violinFilterRef, celloFilterRef,
  scheduledIdsRef,
}: ScheduleTracksOptions): number {
    let lastTime = 0;
    // 調音基準 A4 → 全局微調 cents (440 = 0)。例: 415Hz ≈ -101 cents (巴洛克),
    // 442Hz ≈ +8 cents。疊加進每音的 detune, 對所有樂器一致生效。
    const tuningCents =
      tuningHz === TUNING_DEFAULT
        ? 0
        : 1200 * Math.log2(tuningHz / TUNING_DEFAULT);
    // A3: unison 微離調 — 跨 track 累計「同樂器同音同時」出現序, 第 2+ 個偏一點
    const unisonSeen = new Map<string, number>();
    midi.tracks.forEach((track, trackIdx) => {
      // mute/solo: 跳過不該出聲的 track (連 lastTime 都不算)
      if (!trackPlayable(trackIdx)) return;
      const gain = velGain(trackIdx);
      const key = router.routeTrack(trackIdx, track.name);
      const instrument = router.get(key);
      const isBowedString =
        key === "violin" || key === "viola" || key === "cello";
      // VSCO bank 逐 track snapshot (非排程 callback 內讀 ref): VSCO 是
      // 背景載入, 播放中 settle 不可讓音色曲中切換 — 本次播放用 snapshot,
      // 下一次播放才升級。
      const vscoBank = isBowedString
        ? vscoBankRef.current[key]
        : undefined;
      // 音色 B (NotePerformer-lite v1): 弦樂自然化開啟時, 對弓弦聲部套
      // 樂句弧線力度 / 終止式微緩 / 真連奏重疊。純 velocity/duration 變換,
      // onset 不動 → 跨聲部零失步、游標不受影響。
      const exprNotes =
        humanize && isBowedString
          ? shapePhrasing(
              track.notes.map((n) => ({
                time: n.time,
                duration: n.duration,
                velocity: n.velocity,
                name: n.name,
                midi: n.midi,
              })),
            )
          : track.notes;
      for (const note of exprNotes) {
        const noteTime = note.time * stretch + countInOffset;
        const noteDur = note.duration * stretch;
        // 調音基準 + (A3 humanize 開 + 弓弦) 同音齊奏第 2+ 聲部微離調 → 合併成單一 detune
        let trigPitch: string | number = note.name;
        let detuneCents = tuningCents;
        if (humanize && isBowedString) {
          const uk = `${key}|${note.midi}|${Math.round(note.time * 1000)}`;
          const rank = unisonSeen.get(uk) ?? 0;
          unisonSeen.set(uk, rank + 1);
          detuneCents +=
            UNISON_DETUNE_CENTS[
              Math.min(rank, UNISON_DETUNE_CENTS.length - 1)
            ];
        }
        if (detuneCents !== 0) {
          trigPitch =
            Tone.Frequency(note.name).toFrequency() * 2 ** (detuneCents / 1200);
        }
        const playVel = Math.min(1, note.velocity * gain);
        const id = Tone.Transport.schedule((time) => {
          // A1 力度→亮度: 弓弦在每個音 onset 把該樂器 lowpass cutoff 滑到
          //   對應頻率 — pp 暗 (~3kHz)、ff 亮 (~11kHz), 模擬真實弓壓泛音變化.
          //   setTargetAtTime 20ms 平滑避免 cutoff 跳變的 zipper 雜訊.
          // 弦樂 B 路②: 若 VSCO2 bank 已載入, 用它取代 nbrosowsky 底色,
          //   並依力度挑 soft/loud 力度層 (門檻 0.5)。否則退回 instrument。
          let target = instrument;
          if (isBowedString) {
            // viola 共用 violin 鏈 (v1)
            const filt =
              key === "cello"
                ? celloFilterRef.current
                : violinFilterRef.current;
            if (filt) {
              // violin 3000–11000 (合身); cello 拉高到 6500–15500 — VSCO2 cello
              //   是真取樣, 低力度時 cutoff 砍到 3kHz 會把弓毛質感/上頻悶掉
              //   (Kevin 耳驗:「蓋了布」)。力度層已負責 soft/loud 音色, 濾波只
              //   做輕微點綴, 不再當主要音色機制。
              const base = key === "cello" ? 6500 : 3000;
              const span = key === "cello" ? 9000 : 8000;
              const cutoff = base + playVel ** 1.4 * span;
              filt.frequency.setTargetAtTime(cutoff, time, 0.02);
            }
            // physicalStrings 開時 instrument 已是弓弦物理合成 (router.get
            // 回傳)；不可被 VSCO 取樣覆蓋, 否則物理建模永遠被取樣蓋掉 = 形同沒開。
            if (!physicalStrings) {
              const bank = vscoBank;
              if (bank) {
                // 短音 (<0.22s) 且有 staccato 取樣 → 切 spiccato 一擊取樣,
                // 否則 sustain; 兩者皆依力度挑 soft/loud 層 (門檻 0.5)。
                const artic =
                  noteDur < 0.22 && bank.staccato
                    ? bank.staccato
                    : bank.sustain;
                target = playVel < 0.5 ? artic.soft : artic.loud;
              }
            }
          }
          target.triggerAttackRelease(trigPitch, noteDur, time, playVel);
        }, noteTime);
        scheduledIdsRef.current.push(id);
        if (noteTime + noteDur > lastTime) {
          lastTime = noteTime + noteDur;
        }
      }
    });
  return lastTime;
}
