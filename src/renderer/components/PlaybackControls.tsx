/**
 * PlaybackControls — 播放 / 暫停 / 停止 + 跟隨游標 + 進度條
 *
 * 音色 (首次播放時 async 載入取樣, 失敗則退回合成):
 * - 鋼琴: Salamander Grand Piano 取樣
 * - 小提琴 / 大提琴 / 長笛 / 單簧管: nbrosowsky/tonejs-instruments 取樣
 * - 大鍵琴: gleitz/midi-js-soundfonts (FluidR3) 取樣, 退路為 Karplus-Strong 合成
 * - 其他: PolySynth 退路
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Tone from "tone";
import { Midi } from "@tonejs/midi";
import { PolyBowedString } from "../audio/bowedStringSynth";
import { useSessionStore } from "../stores/sessionStore";
import {
  setHumanizeStrings,
  setTuningHz,
  TUNING_DEFAULT,
  usePlaybackPrefs,
  setUseSamples,
} from "../stores/playbackPrefsStore";
import { VuMeters, type VoiceEnv } from "./VuMeters";
import { logDrill } from "../stores/practiceLogStore";
import {
  getPracticeSettings,
  updateMixer,
  updatePracticeSettings,
} from "../stores/practiceSettingsStore";
import { t, useLocale } from "../utils/i18n";
import { bpmToTempoTerm } from "../utils/tempoTerms";
import { MetronomeVoice } from "../utils/metronomeSounds";
import { VSCO2_MANIFEST } from "../data/vsco2Manifest";
// 取樣 URL / baseUrl / release / 音量 → 單一事實來源 (audio QA harness 量同一份)
import {
  SAMPLER_CONFIGS,
  VSCO_TRIM,
  resolveSamplerBase,
  type SamplerKey as SamplerCfgKey,
} from "../audio/instrumentConfig";
// 音色 B: 譜面感知表現力 (樂句弧線 / 終止式微緩 / 真連奏)
import { shapePhrasing } from "../audio/expressivity";

type PlayState = "idle" | "loading" | "playing" | "paused";

// (VSCO 的 +1 八度校正與逐層增益已由 scripts/vsco-pipeline 烤進 manifest —
//  manifest 音名即 concert pitch, 播放端只需套 gainDb + VSCO_TRIM。)

// 速度顯示根本修: 從原譜 MusicXML 直接讀 BPM (<sound tempo> 優先, 否則
// <per-minute>)。原譜播放器原本借用「改編譜」的 tempo, 沒改編時就退成 %;
// 改讀原譜自己的速度後, 還沒改編也能顯示 ♩=BPM + 義式術語。
function parseSourceBpm(xml: string | null): number | null {
  if (!xml) return null;
  const sound = xml.match(/<sound\b[^>]*\btempo="([\d.]+)"/);
  if (sound) return Math.round(Number.parseFloat(sound[1]));
  const perMin = xml.match(/<per-minute>\s*([\d.]+)\s*<\/per-minute>/);
  if (perMin) return Math.round(Number.parseFloat(perMin[1]));
  return null;
}

/**
 * Karplus-Strong 多聲部撥弦合成器 — wrap a pool of Tone.PluckSynth.
 *
 * Tone.PluckSynth 本身單音, 不能直接餵給 Tone.PolySynth (後者要 Monophonic).
 * 用 round-robin 配置 16 個 voice, 每個 triggerAttackRelease 找下一個 free voice.
 * 對 harpsichord 4-音和弦 + 旋律 8 音同時鳴響的場景綽綽有餘.
 */
class PolyPluckSynth {
  private voices: Tone.PluckSynth[];
  private cursor = 0;
  private _volumeNode: Tone.Volume;
  /** Volume Param 對外 (跟 Tone.PolySynth / Sampler 介面一致 — obj.volume.value). */
  readonly volume: Tone.Param<"decibels">;

  constructor(voiceCount: number, options: Partial<{
    attackNoise: number;
    dampening: number;
    resonance: number;
    release: number;
  }>) {
    this._volumeNode = new Tone.Volume(0);
    this.volume = this._volumeNode.volume;
    this.voices = Array.from({ length: voiceCount }, () => {
      const v = new Tone.PluckSynth({
        // 調過的撥弦參數: 高 attackNoise 給清脆的撥片起音, 低 resonance +
        // 短 release 對應大鍵琴 jack 放開即止音的乾衰減 (不是長殘響)。
        attackNoise: options.attackNoise ?? 4,
        dampening: options.dampening ?? 4500,
        resonance: options.resonance ?? 0.78,
        release: options.release ?? 0.4,
      } as ConstructorParameters<typeof Tone.PluckSynth>[0]);
      v.connect(this._volumeNode);
      return v;
    });
  }

  connect(destination: Tone.ToneAudioNode): this {
    this._volumeNode.connect(destination);
    return this;
  }

  toDestination(): this {
    this._volumeNode.toDestination();
    return this;
  }

  triggerAttackRelease(
    note: string | string[] | number,
    _duration: Tone.Unit.Time,
    time?: Tone.Unit.Time,
    _velocity?: number,
  ): this {
    const notes = Array.isArray(note) ? note : [note];
    for (const n of notes) {
      const v = this.voices[this.cursor];
      this.cursor = (this.cursor + 1) % this.voices.length;
      try {
        v.triggerAttack(n as Tone.Unit.Frequency, time);
      } catch {
        /* ignore — pluck overlap */
      }
    }
    return this;
  }

  dispose(): this {
    this.voices.forEach((v) => {
      v.dispose();
    });
    this._volumeNode.dispose();
    return this;
  }
}


interface InstrumentRouter {
  /** 路由 track index → instrument key ("piano" | "violin" | ...) */
  routeTrack: (trackIndex: number, trackName: string) => string;
  /** 取得對應 instrument 的可發聲節點 */
  get: (key: string) =>
    | Tone.PolySynth | Tone.Sampler | PolyPluckSynth | PolyBowedString;
}

interface PlaybackControlsProps {
  /** 播放對象: source = 原譜, target = 改編結果 (預設 target). */
  side?: "source" | "target";
  /** Compact 模式: 只顯示 ▶/⏸/⏹ 與 progress, 隱藏 loop / 取樣 / 游標模式. */
  compact?: boolean;
  /** 同步比對模式 — 啟用時兩邊面板都顯示游標 (toolbar 主播放器用). 預設
   * false: 只有自己 side 的面板顯示游標 (源譜 / 改編譜 各自的 compact 用,
   * 互不干擾). */
  syncBoth?: boolean;
}

// A3 弦樂自然化: 在共享 vibrato 節點上疊 / 撤 慢速漂移 LFO。depth 與 rate
// 各自獨立漂移 → 去掉「整排弦樂同一個機械抖動」的破綻。module-level (穩定)
// 以免進 effect 依賴。撤除時還原 0.1.54 的固定值 (5.5Hz / depth 0.025)。
function setVibratoHumanize(
  vib: Tone.Vibrato | null,
  depthLfo: { current: Tone.LFO | null },
  rateLfo: { current: Tone.LFO | null },
  on: boolean,
): void {
  if (!vib) return;
  // 防禦: humanize 是錦上添花的疊加, 任何 Tone API 不符都不該弄壞播放
  try {
    if (on) {
      if (!depthLfo.current) {
        const d = new Tone.LFO({
          frequency: 0.18, min: 0.018, max: 0.045, type: "sine",
        });
        d.connect(vib.depth);
        d.start();
        depthLfo.current = d;
      }
      if (!rateLfo.current) {
        const r = new Tone.LFO({
          frequency: 0.12, min: 4.8, max: 6.4, type: "triangle",
        });
        r.connect(vib.frequency);
        r.start();
        rateLfo.current = r;
      }
    } else {
      depthLfo.current?.dispose();
      depthLfo.current = null;
      rateLfo.current?.dispose();
      rateLfo.current = null;
      vib.depth.value = 0.025;
      vib.frequency.value = 5.5;
    }
  } catch {
    /* humanize 套用失敗 → 退回固定 vibrato, 不影響播放 */
  }
}

// A3: unison 微離調的 cents 表 — 同樂器同音同時發聲的第 2+ 聲部各偏一點,
// 去掉完全同相位的「假齊奏」。值小 (±5~12 cents), 像真實合奏的細微音準差。
const UNISON_DETUNE_CENTS = [0, 7, -6, 12, -11, 5];

export function PlaybackControls(
  {
    side = "target", compact = false, syncBoth = false,
  }: PlaybackControlsProps = {} as any,
) {
  useLocale();
  const arrangement = useSessionStore((s) => s.arrangement);
  const sourcePath = useSessionStore((s) => s.sourcePath);
  const sourceMusicXML = useSessionStore((s) => s.sourceMusicXML);
  const setError = useSessionStore((s) => s.setError);
  const setPlaybackMeasure = useSessionStore((s) => s.setPlaybackMeasure);
  const setPlaybackProgress = useSessionStore((s) => s.setPlaybackProgress);
  const playbackProgress = useSessionStore((s) => s.playbackProgress);
  const activeSide = useSessionStore((s) => s.activePlaybackSide);
  const setActiveSide = useSessionStore((s) => s.setActivePlaybackSide);
  const setPlaybackSyncBoth = useSessionStore((s) => s.setPlaybackSyncBoth);
  // 0.1.55 E: 鋼琴練習分手模式 (all/rh/lh)
  const handFocus = useSessionStore((s) => s.practiceHandFocus);
  const requestedLoop = useSessionStore((s) => s.requestedLoop);

  const [state, setState] = useState<PlayState>("idle");
  // 播放音色偏好 (取樣 / 弦樂自然化) — 全域共享 store, 三個播放器同步;
  // 開關 UI 收在工具列 ⚙ 設定 (見 Toolbar)。setUseSamples / setHumanizeStrings
  // 由 store 提供 (見 import)。
  const { useSamples, humanizeStrings, tuningHz, physicalStrings } =
    usePlaybackPrefs();
  const humanizeRef = useRef(humanizeStrings);
  // 調音基準 A4 — 排程時讀 ref 拿當下值 (播放中改不影響已排程音)。
  const tuningHzRef = useRef(tuningHz);
  /** 範圍循環: loopStart/End 為 measure number (1-based), null = 不 loop */
  const [loopStart, setLoopStart] = useState<number | null>(null);
  const [loopEnd, setLoopEnd] = useState<number | null>(null);
  const [loopEnabled, setLoopEnabled] = useState(false);
  // 0.1.64 F3: 選段漸進加速練習 — 每圈 +step BPM 到 max 後維持
  const [loopAccel, setLoopAccel] = useState(false);
  const [loopAccelStep, setLoopAccelStep] = useState(5);
  const [loopAccelMax, setLoopAccelMax] = useState(160);
  /** 慢速練習 — 1.0 = 原速, 0.75 = 75%, 0.5 = 50%. 排程時把 note.time /
   * note.duration 都 ×(1/rate), measureStarts 同樣縮放, 所以播放游標跟得上. */
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  // 速度顯示根本修: 原譜自己的 BPM (從 sourceMusicXML 解析, 換曲才重算)。
  const sourceBpm = useMemo(() => parseSourceBpm(sourceMusicXML), [sourceMusicXML]);
  /** 0.1.54 D: 節拍器 — 開啟後播放時每拍打點. */
  const [metronomeEnabled, setMetronomeEnabled] = useState<boolean>(false);
  /** 聲部 mute — set of track index. 在 handlePlay scheduling 時跳過. */
  const [mutedTracks, setMutedTracks] = useState<Set<number>>(new Set());
  /** 聲部音量重平衡 — track index → 增益(dB). 排程時把 velocity ×10^(dB/20).
   *  只影響播放 (不動譜); 縮編後和聲過響打斷樂句時把和聲聲部調低。 */
  const [trackGains, setTrackGains] = useState<Record<number, number>>({});
  /** 聲部 solo — 非空時只有集合內的 track 出聲 (其餘靜音)。 */
  const [soloTracks, setSoloTracks] = useState<Set<number>>(new Set());
  /** 上一次播放 MIDI 的 track 列表 — 提供 mute popover 用 */
  const [knownTracks, setKnownTracks] = useState<
    { idx: number; name: string }[]
  >([]);
  // VIZ-1 VU: 播放時烤好的 per-track velocity envelope (排程時建, ref 傳給 VuMeters).
  const voiceEnvRef = useRef<VoiceEnv | null>(null);
  // raw velocity → 有效電平 (混音增益 + mute/solo). useCallback 穩定身分,
  // 讓 VuMeters 的 rAF effect 不會因父層 60fps 重繪而重啟。
  const vuLevelFor = useCallback(
    (idx: number, raw: number): number => {
      if (mutedTracks.has(idx)) return 0;
      if (soloTracks.size > 0 && !soloTracks.has(idx)) return 0;
      const db = trackGains[idx] ?? 0;
      return raw * (db === 0 ? 1 : 10 ** (db / 20));
    },
    [mutedTracks, soloTracks, trackGains],
  );
  // arrangement / sourceMusicXML 換了 → 還原該曲此 side 存過的混音 (沒存過 = 空)。
  // 0.1.87 slice 3: 改「清空」為「還原」。per-song+side keying 確保不會把別首的
  // mute(3) 殘留到本首 (新譜 track-3 可能是別的樂器 — 0.1.16 #181 的精神保留)。
  const mixerSkipSaveRef = useRef(false);
  useEffect(() => {
    const m = sourcePath
      ? getPracticeSettings(sourcePath).mixer?.[side]
      : undefined;
    setMutedTracks(new Set(m?.muted ?? []));
    setTrackGains(m?.gains ?? {});
    setSoloTracks(new Set(m?.solo ?? []));
    setKnownTracks([]);
    mixerSkipSaveRef.current = true; // 這輪是還原值, 別馬上回存
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrangement, sourceMusicXML]);
  // 混音改動 → 存進該曲此 side (slice 1 已讓整份 practiceSession 跟著 .sarr 走)。
  useEffect(() => {
    if (mixerSkipSaveRef.current) {
      mixerSkipSaveRef.current = false;
      return;
    }
    if (!sourcePath) return;
    updateMixer(sourcePath, side, {
      gains: trackGains,
      muted: [...mutedTracks],
      solo: [...soloTracks],
    });
  }, [mutedTracks, trackGains, soloTracks, sourcePath, side]);

  // 自動平衡: 依各聲部的「功能」算預設音量 (旋律 0 / 和聲 −, 靠壓低和聲拉開層次),
  // 修「縮編後和聲過響打斷樂句」。track→player 用名稱比對, 對不上就留 0 dB (手動補)。
  const applyAutoBalance = (
    preset: "melodyFirst" | "chamber" | "flat",
  ): void => {
    if (preset === "flat" || !arrangement) {
      setTrackGains({});
      return;
    }
    const TABLE: Record<string, Record<string, number>> = {
      melodyFirst: {
        melody: 0, counter: -4, bass: -2, harmony: -8, ornament: -6, pedal: -10,
      },
      chamber: {
        melody: 0, counter: -2, bass: -1, harmony: -4, ornament: -3, pedal: -6,
      },
    };
    const table = TABLE[preset];
    const PRIORITY = [
      "melody", "counter", "bass", "harmony", "ornament", "pedal",
    ];
    const classify = (fn: string): string => {
      const f = (fn || "").toLowerCase();
      if (f.includes("counter")) return "counter";
      if (f.includes("melod")) return "melody";
      if (f.includes("bass")) return "bass";
      if (f.includes("pedal")) return "pedal";
      if (f.includes("ornament")) return "ornament";
      return "harmony"; // harmony_fill / accompaniment / 其餘內聲部
    };
    const playerClass: Record<string, string> = {};
    for (const a of arrangement.assignments) {
      const pid = a.target.split("/")[0];
      const cls = classify(a.function);
      const prev = playerClass[pid];
      if (!prev || PRIORITY.indexOf(cls) < PRIORITY.indexOf(prev)) {
        playerClass[pid] = cls;
      }
    }
    const norm = (s: string) =>
      (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const gains: Record<number, number> = {};
    for (const tr of knownTracks) {
      const tn = norm(tr.name);
      let cls: string | undefined;
      for (const p of arrangement.players) {
        const pid = norm(p.player_id);
        const pdn = norm(p.display_name);
        if (
          (pid && tn.includes(pid)) ||
          (pdn && tn.includes(pdn)) ||
          (pdn && tn.length >= 3 && pdn.includes(tn))
        ) {
          cls = playerClass[p.player_id];
          if (cls) break;
        }
      }
      const g = cls ? (table[cls] ?? 0) : 0;
      if (g !== 0) gains[tr.idx] = g;
    }
    setTrackGains(gains);
  };
  /** mute popover 開關 */
  const [muteOpen, setMuteOpen] = useState(false);
  const muteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!muteOpen) return;
    const onClick = (e: MouseEvent) => {
      if (muteRef.current && !muteRef.current.contains(e.target as Node)) {
        setMuteOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [muteOpen]);
  // Refs 鏡像給 RAF loop 用 (避免 stale closure)
  const loopStartRef = useRef<number | null>(null);
  const loopEndRef = useRef<number | null>(null);
  const loopEnabledRef = useRef<boolean>(false);
  useEffect(() => {
    loopStartRef.current = loopStart;
  }, [loopStart]);
  useEffect(() => {
    loopEndRef.current = loopEnd;
  }, [loopEnd]);
  useEffect(() => {
    loopEnabledRef.current = loopEnabled;
  }, [loopEnabled]);

  // 0.1.69 C3: 每曲保存 / 恢復 loop 選段 + 練習速度 + 漸進加速設定。
  // 換曲 (sourcePath 變) → 恢復該曲存過的值; 沒存過 → 重設為預設 (不沿用上一
  // 首 — 否則 piece A 的 loop 範圍會套到 measure 數不同的 piece B)。與 C3
  // hook (countInBars / metronomeSoundId / handFocus) 各寫各欄位,
  // 不互相覆寫。Track① slice 2b: 讀寫改走 practiceSettingsStore (響應式單一
  // 來源), 底層仍是同一份 per-song localStorage。
  const loopRateLoadedRef = useRef<string | null>(null);
  const loopRateSkipSaveRef = useRef(false);
  useEffect(() => {
    if (loopRateLoadedRef.current === sourcePath) return;
    loopRateLoadedRef.current = sourcePath;
    loopRateSkipSaveRef.current = true; // 這一輪值可能還是上一首的, 不存
    const saved = sourcePath ? getPracticeSettings(sourcePath) : null;
    setLoopStart(saved?.loopStart ?? null);
    setLoopEnd(saved?.loopEnd ?? null);
    setLoopEnabled(saved?.loopEnabled ?? false);
    setLoopAccel(saved?.loopAccelEnabled ?? false);
    setLoopAccelStep(saved?.loopAccelStep ?? 5);
    setLoopAccelMax(saved?.loopAccelMax ?? 160);
    setPlaybackRate(saved?.playbackRate ?? 1);
  }, [sourcePath]);
  useEffect(() => {
    if (loopRateLoadedRef.current !== sourcePath || !sourcePath) return;
    if (loopRateSkipSaveRef.current) {
      loopRateSkipSaveRef.current = false;
      return;
    }
    updatePracticeSettings(sourcePath, {
      loopStart,
      loopEnd,
      loopEnabled,
      loopAccelEnabled: loopAccel,
      loopAccelStep,
      loopAccelMax,
      playbackRate,
    });
  }, [
    sourcePath,
    loopStart,
    loopEnd,
    loopEnabled,
    loopAccel,
    loopAccelStep,
    loopAccelMax,
    playbackRate,
  ]);

  // 練習模式 — 外部請求 loop 一段 (PracticePanel 點選最難小節)
  useEffect(() => {
    if (!requestedLoop?.tick) return;
    setLoopStart(requestedLoop.start);
    setLoopEnd(requestedLoop.end);
    setLoopEnabled(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedLoop?.tick]);

  const pianoRef = useRef<Tone.Sampler | Tone.PolySynth | null>(null);
  const violinRef = useRef<Tone.Sampler | Tone.PolySynth | null>(null);
  const celloRef = useRef<Tone.Sampler | Tone.PolySynth | null>(null);
  const fluteRef = useRef<Tone.Sampler | Tone.PolySynth | null>(null);
  const clarinetRef = useRef<Tone.Sampler | Tone.PolySynth | null>(null);
  /** 古典吉他取樣 (魯特琴路由也指向此 sampler — 最接近的撥弦音色). */
  const guitarRef = useRef<Tone.Sampler | Tone.PolySynth | null>(null);
  const harpRef = useRef<Tone.Sampler | Tone.PolySynth | null>(null);
  /** 大鍵琴: 取樣 (gleitz FluidR3); 退路為 Karplus-Strong 撥弦合成. */
  const harpsichordRef = useRef<Tone.Sampler | PolyPluckSynth | null>(null);
  const harpsichordFallbackRef = useRef<PolyPluckSynth | null>(null);
  const fallbackRef = useRef<Tone.PolySynth | null>(null);
  const violinFallbackRef = useRef<Tone.PolySynth | null>(null);
  // C1 物理建模: 弓弦 Karplus-Strong (physicalStrings 開啟時取代取樣/合成)
  const violinPhysicalRef = useRef<PolyBowedString | null>(null);
  const celloPhysicalRef = useRef<PolyBowedString | null>(null);
  // A3: 弦樂自然化的 vibrato 漂移 LFO — humanize 開啟時才建立 (疊在共享 vibrato 上)
  const vibDepthLfoRef = useRef<Tone.LFO | null>(null);
  const vibRateLfoRef = useRef<Tone.LFO | null>(null);
  /** 全局 reverb — 讓所有樂器有些空間感, 不再像乾的合成 sample. */
  const reverbRef = useRef<Tone.Reverb | null>(null);
  /** 0.1.61: master brickwall limiter — 接在 reverb 之後、destination 之前.
   * 大鍵琴提升音量後 (見下) 密集和弦可能逼近 0dBFS; -1dB 限制器當保險,
   * 透明地擋住削波尖峰, 不影響一般段落。 */
  const limiterRef = useRef<Tone.Limiter | null>(null);
  /** 0.1.54 F: 弦樂專屬 vibrato — violin/cello 取樣 → vibrato → reverb,
   * 讓長音不再死直. depth 細微 (0.025), frequency 5.5Hz 對應古典 vibrato. */
  const stringVibratoRef = useRef<Tone.Vibrato | null>(null);
  // A1 (力度→亮度): 弓弦每件樂器一個 lowpass, cutoff 隨每個音的力度在 onset
  //   滑到對應頻率 — 真實弦樂大聲時泛音更亮、弱奏更暗 (取樣本身只有音量差).
  // A4 (立體聲定位): violin/上方弦樂略偏左、cello/低音略偏右, 給合奏空間分離;
  //   幅度刻意細微 (±0.12) 讓獨奏聽起來仍近乎置中, 不干擾.
  const violinFilterRef = useRef<Tone.Filter | null>(null);
  const celloFilterRef = useRef<Tone.Filter | null>(null);
  const violinPannerRef = useRef<Tone.Panner | null>(null);
  const celloPannerRef = useRef<Tone.Panner | null>(null);
  // 弦樂 B 路②: VSCO2 多 articulation 取樣 bank (violin/viola/cello)。
  //   sustain 載入成功才啟用該樂器 (取代 nbrosowsky 底色); staccato 為可選
  //   加值層 — 排程時短音切到 staccato 取樣 (見 schedule loop)。
  //   每層 sampler 音量 = manifest gainDb (管線逐音符量測對齊) + VSCO_TRIM。
  /** 所有建構過的 VSCO sampler (含未 settle 的) — unmount dispose 用。 */
  const vscoPendingRef = useRef<Tone.Sampler[]>([]);
  const vscoBankRef = useRef<
    Record<
      string,
      {
        sustain: { soft: Tone.Sampler; loud: Tone.Sampler };
        staccato?: { soft: Tone.Sampler; loud: Tone.Sampler };
      }
    >
  >({});
  const samplesLoadedRef = useRef(false);
  const sampleLoadFailedRef = useRef(false);
  // 防重入: 啟動播放是 async (取 MIDI + 首次載入取樣)。期間若再次點擊,
  // 第二次 handlePlay 會與第一次並行搶 Tone.Transport (singleton) —
  // stopAllScheduled 互砍排程、startTracking 開出兩個 RAF loop, 造成
  // 「有聲音沒游標 / 有游標沒聲音」這類錯亂。ref 是同步的, 能擋住連點
  // (button disabled 依賴 re-render, 來不及擋住極快的第二下)。
  const playStartingRef = useRef(false);

  const scheduledIdsRef = useRef<number[]>([]);
  const rafIdRef = useRef<number | null>(null);
  const totalDurationRef = useRef<number>(0);
  /** 預計算的 measure 邊界時間表 (秒),index 0 = 第 1 小節起始 */
  const measureStartsRef = useRef<number[]>([]);
  /** 0.1.64 F3: 選段加速時 measureStarts 只含區段 → 還原真實小節號的 offset */
  const measureNumberOffsetRef = useRef<number>(0);
  /** 0.1.64 F3: 選段加速練習進行中 (rAF seek-loop 改由 per-pass restart 接管) */
  const accelActiveRef = useRef<boolean>(false);
  // 0.1.68 C4: 進行中的選段加速「練習回合」metadata — 結束時自動寫 practice log
  const drillRunRef = useRef<{
    startedAt: number;
    measureFrom: number;
    measureTo: number;
    bpmFrom: number;
    bpmReached: number;
    passes: number;
  } | null>(null);
  /** 0.1.54 D: 節拍器 — woodblock 風格 synth (高音短 decay) + transport
   * scheduleRepeat 的 id, 停止時 dispose / clear. */
  // 0.1.65 C1: 播放中點擊與獨立節拍器共用 MetronomeVoice (修 #4 分裂)
  const metronomeVoiceRef = useRef<MetronomeVoice | null>(null);
  const metronomeScheduleIdRef = useRef<number | null>(null);
  const metronomeEnabledRef = useRef<boolean>(false);
  useEffect(() => {
    metronomeEnabledRef.current = metronomeEnabled;
  }, [metronomeEnabled]);

  useEffect(() => {
    return () => {
      stopAllScheduled();
      cancelRaf();
      pianoRef.current?.dispose?.();
      violinRef.current?.dispose?.();
      celloRef.current?.dispose?.();
      fluteRef.current?.dispose?.();
      clarinetRef.current?.dispose?.();
      guitarRef.current?.dispose?.();
      harpRef.current?.dispose?.();
      harpsichordRef.current?.dispose?.();
      harpsichordFallbackRef.current?.dispose?.();
      fallbackRef.current?.dispose?.();
      violinFallbackRef.current?.dispose?.();
      violinPhysicalRef.current?.dispose();
      celloPhysicalRef.current?.dispose();
      reverbRef.current?.dispose?.();
      limiterRef.current?.dispose?.();
      stringVibratoRef.current?.dispose?.();
      violinFilterRef.current?.dispose?.();
      celloFilterRef.current?.dispose?.();
      violinPannerRef.current?.dispose?.();
      celloPannerRef.current?.dispose?.();
      for (const s of vscoPendingRef.current) s.dispose?.();
      vscoPendingRef.current = [];
      for (const bank of Object.values(vscoBankRef.current)) {
        for (const artic of [bank.sustain, bank.staccato]) {
          artic?.soft.dispose?.();
          artic?.loud.dispose?.();
        }
      }
      vscoBankRef.current = {};
      metronomeVoiceRef.current?.dispose();
      pianoRef.current = null;
      violinRef.current = null;
      celloRef.current = null;
      fluteRef.current = null;
      clarinetRef.current = null;
      guitarRef.current = null;
      harpRef.current = null;
      harpsichordRef.current = null;
      harpsichordFallbackRef.current = null;
      fallbackRef.current = null;
      violinFallbackRef.current = null;
      violinPhysicalRef.current = null;
      celloPhysicalRef.current = null;
      reverbRef.current = null;
      limiterRef.current = null;
      violinFilterRef.current = null;
      celloFilterRef.current = null;
      violinPannerRef.current = null;
      celloPannerRef.current = null;
      vibDepthLfoRef.current?.dispose();
      vibDepthLfoRef.current = null;
      vibRateLfoRef.current?.dispose();
      vibRateLfoRef.current = null;
      stringVibratoRef.current = null;
      metronomeVoiceRef.current = null;
    };
  }, []);

  // humanize 切換 (來自共享 store) → 同步 ref + 即時套用 vibrato 漂移
  useEffect(() => {
    humanizeRef.current = humanizeStrings;
    setVibratoHumanize(
      stringVibratoRef.current,
      vibDepthLfoRef,
      vibRateLfoRef,
      humanizeStrings,
    );
  }, [humanizeStrings]);

  // 調音基準 (來自共享 store) → 同步 ref。下次播放 / loop 回跳即生效。
  useEffect(() => {
    tuningHzRef.current = tuningHz;
  }, [tuningHz]);

  // 載入樂器
  const ensureInstruments = async (): Promise<InstrumentRouter> => {
    // === 全局 reverb master bus ===
    // 所有樂器都先 connect 進 reverb, reverb → limiter → destination.
    // wet=0.12 讓房間感不會蓋掉旋律. decay=1.4 對應小室內樂的空間.
    if (!limiterRef.current) {
      limiterRef.current = new Tone.Limiter(-1).toDestination();
    }
    if (!reverbRef.current) {
      // 0.1.96 A2: 略放大房間 (decay 1.4→1.9) + preDelay 22ms 讓直達音與殘響分離,
      //   更接近小型音樂廳而非乾錄音室; wet 仍保守 (0.13) 避免蓋掉旋律清晰度.
      //   (真正的錄製廳堂 IR convolution 需外掛 IR 音檔, 列為 A2 後續資產升級.)
      const rv = new Tone.Reverb({ decay: 1.9, preDelay: 0.022, wet: 0.13 });
      rv.connect(limiterRef.current);
      // Tone.Reverb 用 async generate impulse response; 等它 ready 再返回
      try {
        await rv.ready;
      } catch {
        /* ignore */
      }
      reverbRef.current = rv;
    }
    const bus = reverbRef.current as Tone.Reverb;

    // 0.1.54 F: 弦樂 vibrato 節點 — 介於 string sampler 與 reverb 之間.
    // 取一次, 多個 string sampler 共享 (subtle: depth=0.025, 5.5Hz 古典感).
    if (!stringVibratoRef.current) {
      stringVibratoRef.current = new Tone.Vibrato({
        frequency: 5.5,
        depth: 0.025,
        type: "sine",
      });
      stringVibratoRef.current.connect(bus);
    }
    const stringVib = stringVibratoRef.current;
    // A3: humanize 已開 (持久化) → vibrato 建立後立即套上漂移
    setVibratoHumanize(
      stringVib, vibDepthLfoRef, vibRateLfoRef, humanizeRef.current,
    );

    // A1+A4: 弓弦每件樂器的 [力度→亮度 lowpass] → [立體聲定位] → 共享 vibrato.
    // rolloff -12 取較緩斜率減少染色; cutoff 初值給中間值, 播放時每音再依力度滑動.
    if (!violinFilterRef.current) {
      const f = new Tone.Filter({ type: "lowpass", frequency: 6000, rolloff: -12 });
      const p = new Tone.Panner(-0.12);
      f.connect(p);
      p.connect(stringVib);
      violinFilterRef.current = f;
      violinPannerRef.current = p;
    }
    if (!celloFilterRef.current) {
      // 0.1.103: cello cutoff 拉高 (5000→9000) — 配合 VSCO2 真取樣不被悶掉。
      const f = new Tone.Filter({ type: "lowpass", frequency: 9000, rolloff: -12 });
      const p = new Tone.Panner(0.12);
      f.connect(p);
      p.connect(stringVib);
      celloFilterRef.current = f;
      celloPannerRef.current = p;
    }
    const violinChainIn = violinFilterRef.current;
    const celloChainIn = celloFilterRef.current;

    // Fallback synth (純合成,通用)
    if (!fallbackRef.current) {
      fallbackRef.current = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "triangle" },
        envelope: { attack: 0.02, decay: 0.1, sustain: 0.5, release: 0.4 },
      });
      fallbackRef.current.connect(bus);
      fallbackRef.current.volume.value = -8;
    }
    // Violin fallback (鋸齒波 + 長 attack 模擬弓奏)
    if (!violinFallbackRef.current) {
      violinFallbackRef.current = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "sawtooth" },
        envelope: { attack: 0.1, decay: 0.2, sustain: 0.7, release: 0.3 },
      });
      violinFallbackRef.current.connect(bus);
      violinFallbackRef.current.volume.value = -10;
    }
    // C1 弓弦物理建模 (實驗性): physicalStrings 開啟才建立。接進與取樣相同的
    // A1濾波 → panner → vibrato → reverb 鏈, 共用亮度/空間感。
    // 輸出增益刻意壓低 (0.9→0.34): 弓弦是「持續音」, 平均能量遠高於會衰減的取樣
    //   (取樣弦樂在 -8dB 但會 decay), 同峰值下聽感大很多 → 不壓會蓋掉鋼琴伴奏。
    //   使用者仍可用播放混音台逐聲部微調。
    if (physicalStrings && violinChainIn && !violinPhysicalRef.current) {
      violinPhysicalRef.current = new PolyBowedString(12, 0.34, "violin")
        .connect(violinChainIn);
    }
    if (physicalStrings && celloChainIn && !celloPhysicalRef.current) {
      celloPhysicalRef.current = new PolyBowedString(10, 0.36, "cello")
        .connect(celloChainIn);
    }
    // 弓弦物理建模的 Tone.FeedbackCombFilter 是 AudioWorklet, processor module
    // 經 addModule 從 blob 非同步載入 (見 index.html CSP script-src blob:)。
    // 等它 ready 再回 router, 否則首次播放頭幾個音會在 comb 接通前送出 → 漏掉。
    if (physicalStrings && (violinPhysicalRef.current || celloPhysicalRef.current)) {
      // workletsAreReady 在 Tone 的 Context 上是 runtime 方法, 但沒被列進
      // BaseContext 的 .d.ts → 窄轉型存取。回傳 _workletPromise (FeedbackCombFilter
      // 建構時就已設好)。
      const ctx = Tone.getContext() as unknown as {
        workletsAreReady?: () => Promise<void>;
      };
      try {
        await ctx.workletsAreReady?.();
      } catch {
        /* 理論上 CSP 修好後不會走到; 失敗也不擋其餘樂器播放 */
      }
    }
    // Harpsichord 退路: Karplus-Strong 撥弦合成 (Tone.PluckSynth pool).
    // 取樣載入失敗或使用者關閉取樣時使用; 取樣可用時改用下方 Sampler.
    if (!harpsichordFallbackRef.current) {
      const hps = new PolyPluckSynth(16, {});
      hps.connect(bus);
      // 0.1.61: Karplus-Strong pluck 退路提升 (-9→-4) — 與下方取樣器一致補償
      hps.volume.value = -4;
      harpsichordFallbackRef.current = hps;
    }

    if (useSamples && !samplesLoadedRef.current && !sampleLoadFailedRef.current) {
      // 逐樂器獨立載入取樣。關鍵: 不再用全域 await Tone.loaded() —
      // 那個只要「任何一個」樂器的任何一個取樣檔失敗就整批 reject, 害得
      // 整個四重奏 (violin/cello) 一起退成刺耳的合成器音色 (使用者回報的
      // 「音色像合成器/破音」)。改成每個 sampler 用自己的 onload/onerror
      // 結算, 單一樂器失敗只回退它自己, 其餘樂器照常使用真實取樣。
      const buildSampler = (
        urls: Record<string, string>,
        baseUrl: string,
        release: number,
        volume: number,
      ): { sampler: Tone.Sampler; ready: Promise<void> } => {
        let settle: () => void = () => {};
        const ready = new Promise<void>((res) => {
          settle = res;
        });
        const sampler = new Tone.Sampler({
          urls,
          baseUrl,
          release,
          onload: () => settle(),
          onerror: () => settle(),
        });
        sampler.connect(bus);
        sampler.volume.value = volume;
        // 逾時保險: 20 秒還沒結算就放行 (避免 await 永遠卡死)
        window.setTimeout(() => settle(), 20_000);
        return { sampler, ready };
      };

      // 設定 (urls/baseUrl/release/volume) 全部來自 instrumentConfig —
      // QA harness 量同一份, 這裡改值會被 audio-qa 的 baseline 漂移斷言抓到。
      // 核心取樣優先用「隨 app 散布」的本地檔 (sa-samples://) — 零網路依賴、
      // 離線可用、不受 CDN 影響; 無本地取樣 (dev 未跑 fetch 腳本) 退回 CDN。
      const localRoot = await window.scoreArranger.engine
        .samplesLocalRoot()
        .catch(() => null);
      const fromCfg = (k: SamplerCfgKey) => {
        const c = SAMPLER_CONFIGS[k];
        return buildSampler(
          c.urls, resolveSamplerBase(k, localRoot), c.release, c.volume,
        );
      };
      const piano = fromCfg("piano");
      const violin = fromCfg("violin");
      const cello = fromCfg("cello");
      const flute = fromCfg("flute");
      const clarinet = fromCfg("clarinet");
      const guitar = fromCfg("guitar");
      const harp = fromCfg("harp");
      const harpsichord = fromCfg("harpsichord");
      // 只 await 核心 8 件 (共幾 MB mp3) — VSCO (數百 MB WAV) 絕不能放進這個
      // await: 0.1.116 教訓 — 頻寬被 VSCO 吃光, Salamander 鋼琴在 20s settle
      // timeout 內載不完 → loaded=false → 退回三角波合成器 (鋼琴音色變糟)。
      const all = [
        piano, violin, cello, flute, clarinet, guitar, harp, harpsichord,
      ];
      await Promise.all(all.map((x) => x.ready));

      // 逐一結算: 真的載入完成 (.loaded) 才用取樣器, 否則回退該樂器合成器。
      pianoRef.current = piano.sampler.loaded
        ? piano.sampler
        : fallbackRef.current;
      violinRef.current = violin.sampler.loaded
        ? violin.sampler
        : violinFallbackRef.current;
      celloRef.current = cello.sampler.loaded
        ? cello.sampler
        : violinFallbackRef.current;
      // 0.1.54 F: 把成功載入的 violin/cello sampler 從 bus 改接弦樂鏈.
      // 0.1.96 A1+A4: 改接 [力度→亮度 filter] → [panner] → vibrato (見上方建鏈).
      // disconnect 必先呼叫 (Tone connect 是 add-edge 不是 replace).
      if (violin.sampler.loaded) {
        try {
          violin.sampler.disconnect();
          violin.sampler.connect(violinChainIn);
        } catch {
          violin.sampler.connect(bus);  // 失敗 fallback 直接回 bus
        }
      }
      if (cello.sampler.loaded) {
        try {
          cello.sampler.disconnect();
          cello.sampler.connect(celloChainIn);
        } catch {
          cello.sampler.connect(bus);
        }
      }
      // 弦樂 B 路②: VSCO2 多 articulation bank — 在核心樂器 settle「之後」
      // 才開始抓 (給核心全頻寬) 且不 await: 載完才掛 bank。排程端逐 track
      // snapshot bank → 播放中不換音色, 下一次播放自動升級成 VSCO。
      // 每層 volume = manifest gainDb (管線逐音符量測對齊 -20dBFS) +
      // per-family trim (audio-qa 校準對齊 nbrosowsky 平衡基準)。
      const VSCO_RELEASE: Record<string, number> = {
        violin: 0.6, viola: 0.7, cello: 0.8,
      };
      const vscoBuilds: Record<
        string,
        Record<string, { soft: ReturnType<typeof buildSampler>;
          loud: ReturnType<typeof buildSampler> }>
      > = {};
      for (const inst of ["violin", "viola", "cello"] as const) {
        vscoBuilds[inst] = {};
        for (const artic of ["sustain", "staccato"] as const) {
          const a = VSCO2_MANIFEST[inst]?.[artic];
          if (!a) continue;
          const rel = artic === "staccato" ? 0.3 : VSCO_RELEASE[inst];
          vscoBuilds[inst][artic] = {
            soft: buildSampler(a.soft.urls, "", rel, a.soft.gainDb + VSCO_TRIM[inst]),
            loud: buildSampler(a.loud.urls, "", rel, a.loud.gainDb + VSCO_TRIM[inst]),
          };
        }
      }
      const vscoAll = Object.values(vscoBuilds)
        .flatMap((artics) => Object.values(artics))
        .flatMap((l) => [l.soft, l.loud]);
      // unmount 清理需涵蓋「尚未 settle 進 bank」的 sampler
      // (dispose 冪等, 與 bank 內同物件重複 dispose 無害)
      vscoPendingRef.current.push(...vscoAll.map((b) => b.sampler));

      // sustain 兩力度層都載入成功才啟用該樂器的 bank, 並把 sampler 改接
      // 弦樂鏈 (filter→panner→vibrato)。任一層失敗就不建 bank →
      // schedule loop 自動退回 nbrosowsky violin/cello。
      const settleVsco = (
        key: string,
        builds: (typeof vscoBuilds)[string],
        chainIn: typeof violinChainIn,
      ) => {
        const connectLayer = (l: { soft: Tone.Sampler; loud: Tone.Sampler }) => {
          for (const s of [l.soft, l.loud]) {
            try {
              s.disconnect();
              s.connect(chainIn);
            } catch {
              s.connect(bus);
            }
          }
          return l;
        };
        const sus = builds.sustain;
        // sustain 必須兩層都載入才啟用該樂器 (否則退回 nbrosowsky/violin 底色)
        if (!sus?.soft.sampler.loaded || !sus.loud.sampler.loaded) return;
        const bank: (typeof vscoBankRef.current)[string] = {
          sustain: connectLayer({ soft: sus.soft.sampler, loud: sus.loud.sampler }),
        };
        // staccato 為可選加值層 — 載入失敗就只用 sustain
        const st = builds.staccato;
        if (st?.soft.sampler.loaded && st.loud.sampler.loaded) {
          bank.staccato = connectLayer({
            soft: st.soft.sampler, loud: st.loud.sampler,
          });
        }
        vscoBankRef.current[key] = bank;
      };
      void Promise.all(vscoAll.map((x) => x.ready)).then(() => {
        settleVsco("violin", vscoBuilds.violin, violinChainIn);
        // viola 共用 violin 的亮度/定位鏈 (v1 — 專屬鏈列為後續)
        settleVsco("viola", vscoBuilds.viola, violinChainIn);
        settleVsco("cello", vscoBuilds.cello, celloChainIn);
      });
      fluteRef.current = flute.sampler.loaded
        ? flute.sampler
        : fallbackRef.current;
      clarinetRef.current = clarinet.sampler.loaded
        ? clarinet.sampler
        : fallbackRef.current;
      guitarRef.current = guitar.sampler.loaded
        ? guitar.sampler
        : fallbackRef.current;
      harpRef.current = harp.sampler.loaded
        ? harp.sampler
        : fallbackRef.current;
      harpsichordRef.current = harpsichord.sampler.loaded
        ? harpsichord.sampler
        : harpsichordFallbackRef.current;
      // 沒載成功的 sampler 釋放掉省記憶體
      for (const x of all) {
        if (!x.sampler.loaded) x.sampler.dispose?.();
      }
      const failed = all.filter((x) => !x.sampler.loaded).length;
      if (failed > 0) {
        console.warn(
          `[playback] ${failed} 種樂器取樣未載入, 已逐樂器回退合成`,
        );
      }
      sampleLoadFailedRef.current = failed > 0;
      samplesLoadedRef.current = true;
    } else if (!pianoRef.current || !violinRef.current) {
      pianoRef.current = pianoRef.current ?? fallbackRef.current;
      violinRef.current = violinRef.current ?? violinFallbackRef.current;
    }

    return {
      routeTrack: (_idx, name) => {
        const low = name.toLowerCase();
        // harpsichord 必須在 piano fallback 前先檢查 (因預設 fallback 是 piano)
        if (low.includes("harpsichord") || low.includes("clavecin")
          || low.includes("cembalo")) return "harpsichord";
        if (
          low.includes("cello")
          || low.includes("violoncello")
          || low.includes("contrabass")
          || low.includes("double_bass")
          || low.includes("bass_voice")
        ) return "cello";
        // viola 先於 violin 判斷 (VSCO 有真中提琴取樣; 沒載入時 get() 退回
        // violin 底色, 行為與舊版一致)。alto 聲部音域近中提琴, 一併路由。
        if (low.includes("viola") || low.includes("alto")) return "viola";
        if (
          low.includes("violin") || low.includes("vln")
          || low.includes("vl.") || low.includes("violino")
          || low.includes("soprano")
        ) return "violin";
        if (low.includes("flute") || low.includes("piccolo")) return "flute";
        if (
          low.includes("clarinet") || low.includes("oboe")
          || low.includes("bassoon")
        ) return "clarinet";
        if (
          low.includes("tenor") || low.includes("horn")
        ) return "clarinet";
        // 撥弦樂器: 魯特琴沒有專屬取樣 → 路由到吉他 sampler (最近的撥弦音色)
        if (low.includes("guitar") || low.includes("lute")) return "guitar";
        if (low.includes("harp")) return "harp";
        return "piano";
      },
      get: (key) => {
        if (key === "violin" || key === "viola") {
          // viola 無 nbrosowsky 取樣 → 底色退回 violin (與舊版行為一致);
          // VSCO viola bank 載入時由 schedule loop 覆蓋成真中提琴取樣。
          if (physicalStrings && violinPhysicalRef.current)
            return violinPhysicalRef.current;
          return violinRef.current ?? violinFallbackRef.current!;
        }
        if (key === "cello") {
          if (physicalStrings && celloPhysicalRef.current)
            return celloPhysicalRef.current;
          return celloRef.current ?? violinFallbackRef.current!;
        }
        if (key === "flute") return fluteRef.current ?? fallbackRef.current!;
        if (key === "clarinet") return clarinetRef.current ?? fallbackRef.current!;
        if (key === "guitar") return guitarRef.current ?? fallbackRef.current!;
        if (key === "harp") return harpRef.current ?? fallbackRef.current!;
        if (key === "harpsichord") {
          return harpsichordRef.current ?? harpsichordFallbackRef.current!;
        }
        return pianoRef.current ?? fallbackRef.current!;
      },
    };
  };

  const stopAllScheduled = () => {
    Tone.Transport.stop();
    Tone.Transport.cancel(0);
    scheduledIdsRef.current = [];
    // 0.1.54 D: cancel(0) 也會清掉 metronome 的 scheduleRepeat, 重置 id 即可.
    metronomeScheduleIdRef.current = null;
    // 0.1.68 C4: 加速練習結束 → 自動記一筆 drill 到 practice log (≥1 圈才記,
    // 避免誤觸/秒停產生雜訊)。選段→count-in→loop+漸進加速→自動寫 log 的收尾。
    const run = drillRunRef.current;
    if (run && run.passes >= 1) {
      logDrill(
        sourcePath ?? undefined,
        sourcePath ?? arrangement?.name ?? undefined,
        run.startedAt,
        {
          measure_from: run.measureFrom,
          measure_to: run.measureTo,
          bpm_from: run.bpmFrom,
          bpm_to: run.bpmReached,
          passes: run.passes,
        },
      );
    }
    drillRunRef.current = null;
    // 0.1.64 F3: 重置選段加速狀態 (handlePlay 進 F3 分支會在此之後再開)
    accelActiveRef.current = false;
    measureNumberOffsetRef.current = 0;
  };

  const cancelRaf = () => {
    if (rafIdRef.current != null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  };

  /** 二分搜尋: 在 measure 起始時間表中找 seconds 對應的 measure (1-based) */
  const findMeasureAt = (seconds: number): number => {
    const starts = measureStartsRef.current;
    if (starts.length === 0) return 1;
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= seconds) lo = mid;
      else hi = mid - 1;
    }
    // 0.1.64 F3: 選段加速時 measureStarts 只含區段, 加 offset 還原真實小節號
    return lo + 1 + measureNumberOffsetRef.current;
  };

  /** 從 MIDI 預計算每個 measure 起始的秒數 (支援變速 / 變拍號) */
  const computeMeasureStarts = (
    midi: Midi,
    pickupQuarters: number = 0,
  ): number[] => {
    const tsigs = [...midi.header.timeSignatures].sort(
      (a, b) => a.ticks - b.ticks,
    );
    if (tsigs.length === 0) {
      // 缺拍號 → 預設 4/4
      tsigs.push({
        ticks: 0,
        timeSignature: [4, 4],
        measures: 0,
      } as unknown as (typeof tsigs)[number]);
    }

    let maxTime = 0;
    for (const track of midi.tracks) {
      for (const n of track.notes) {
        const end = n.time + n.duration;
        if (end > maxTime) maxTime = end;
      }
    }
    if (maxTime === 0) return [0];

    const ppq = midi.header.ppq;
    const starts: number[] = [];
    let measureTicks = 0;
    // safety 上限避免極端 MIDI 卡死
    for (let i = 0; i < 10_000; i++) {
      const startSec = midi.header.ticksToSeconds(measureTicks);
      starts.push(startSec);
      if (startSec > maxTime + 1) break;
      // 此 measure 適用的 timeSignature
      let tsig = tsigs[0];
      for (const t of tsigs) {
        if (t.ticks <= measureTicks) tsig = t;
        else break;
      }
      const [num, denom] = tsig.timeSignature;
      const measureTickLen = (ppq * num * 4) / denom;
      // 第一個小節是起拍 (不完全) 時用較短的 ticks, 後續正常。
      // 不修這個的話 starts[1] 會晚 (整段 - 起拍) 拍, 游標跟著延遲。
      const thisMeasureTicks = (i === 0 && pickupQuarters > 0)
        ? ppq * pickupQuarters
        : measureTickLen;
      measureTicks += thisMeasureTicks;
    }
    return starts;
  };

  /**
   * 0.1.63 F2: 逐拍時間表 (跟隨曲中變速 / 變拍號)。
   * 用 ticksToSeconds 算每一拍的實際秒數 — 變速段落自動跟上, 不再用固定間隔。
   * 一拍 = 拍號分母單位 (4/4→四分, 6/8→八分); accent = 每小節第 1 拍。
   * 回傳未 stretch 的秒數 (與 measureStarts 一致, 呼叫端再 ×stretch + offset)。
   */
  const computeBeatGrid = (
    midi: Midi,
    pickupQuarters: number = 0,
  ): { time: number; accent: boolean }[] => {
    const tsigs = [...midi.header.timeSignatures].sort(
      (a, b) => a.ticks - b.ticks,
    );
    if (tsigs.length === 0) {
      tsigs.push({
        ticks: 0, timeSignature: [4, 4], measures: 0,
      } as unknown as (typeof tsigs)[number]);
    }
    let maxTime = 0;
    for (const track of midi.tracks) {
      for (const n of track.notes) {
        const end = n.time + n.duration;
        if (end > maxTime) maxTime = end;
      }
    }
    if (maxTime === 0) return [];

    const ppq = midi.header.ppq;
    const grid: { time: number; accent: boolean }[] = [];
    let measureTicks = 0;
    for (let i = 0; i < 10_000; i++) {
      let tsig = tsigs[0];
      for (const t of tsigs) {
        if (t.ticks <= measureTicks) tsig = t;
        else break;
      }
      const [num, denom] = tsig.timeSignature;
      const beatTicks = (ppq * 4) / denom;
      const isPickup = i === 0 && pickupQuarters > 0;
      const measureTickLen = isPickup ? ppq * pickupQuarters : beatTicks * num;
      const beatsThis = isPickup
        ? Math.max(1, Math.round(measureTickLen / beatTicks))
        : num;
      for (let b = 0; b < beatsThis; b++) {
        const sec = midi.header.ticksToSeconds(measureTicks + b * beatTicks);
        if (sec > maxTime + 0.5) return grid;
        grid.push({ time: sec, accent: !isPickup && b === 0 });
      }
      measureTicks += measureTickLen;
      if (midi.header.ticksToSeconds(measureTicks) > maxTime + 1) break;
    }
    return grid;
  };

  const startTracking = () => {
    let prevMeasure = -1;
    // start("+0.1") 後約 100ms 內 Tone.Transport.state 仍是 "stopped" —
    // 這段啟動空窗期絕不可 return, 否則 rAF loop 第一幀就死掉,
    // setPlaybackMeasure 永遠不會被呼叫 → playbackMeasure 卡在 null →
    // 譜面播放游標完全不出現。改用 sawStarted 旗標: 只有「曾 started
    // 之後又離開 started」才收工; 啟動前最多寬限 4 秒。
    let sawStarted = false;
    const trackBegin = performance.now();
    const loop = () => {
      const tstate = Tone.Transport.state;
      if (tstate === "started") {
        sawStarted = true;
      } else if (sawStarted) {
        rafIdRef.current = null;  // 播完 / 暫停 / 停止 → 收工
        return;
      } else if (performance.now() - trackBegin > 4000) {
        rafIdRef.current = null;  // 4 秒還沒啟動 → 視為失敗, 別讓 loop 永跑
        return;
      }
      const seconds = Tone.Transport.seconds;
      const total = totalDurationRef.current;
      const progress = total > 0 ? Math.min(1, seconds / total) : 0;
      setPlaybackProgress(progress);

      const measure = findMeasureAt(seconds);

      // === 範圍循環 ===
      const lStart = loopStartRef.current;
      const lEnd = loopEndRef.current;
      if (
        loopEnabledRef.current && lStart != null && lEnd != null
        && lEnd > lStart && !accelActiveRef.current
      ) {
        const starts = measureStartsRef.current;
        const endIdx = Math.min(lEnd - 1, starts.length - 1);
        const startIdx = Math.max(0, lStart - 1);
        const loopEndSec = endIdx + 1 < starts.length
          ? starts[endIdx + 1]
          : total;
        if (seconds >= loopEndSec) {
          const loopStartSec = starts[startIdx] ?? 0;
          Tone.Transport.seconds = loopStartSec;
          prevMeasure = -1;
        }
      }

      if (measure !== prevMeasure) {
        setPlaybackMeasure(measure);
        prevMeasure = measure;
      }
      rafIdRef.current = requestAnimationFrame(loop);
    };
    rafIdRef.current = requestAnimationFrame(loop);
  };

  const handlePlay = async () => {
    if (state === "paused") {
      Tone.Transport.start();
      startTracking();
      setState("playing");
      setActiveSide(side);
      setPlaybackSyncBoth(syncBoth);
      return;
    }
    if (state === "playing") return;
    // 已在啟動另一次播放 → 忽略連點 (見 playStartingRef 宣告處)
    if (playStartingRef.current) return;
    // source 模式: 需要 sourcePath; target 模式: 需要 arrangement
    if (side === "source" && !sourcePath && !sourceMusicXML) {
      setError(t("playback.error.noSource"));
      return;
    }
    if (side === "target" && !arrangement) {
      setError(t("playback.error.noArrangement"));
      return;
    }

    playStartingRef.current = true;
    setState("loading");
    setError(null);
    setActiveSide(side);
    // toolbar 同步比對模式: 設旗標, 讓兩邊面板都顯示游標 (ScoreViewer 那邊
    // 透過 store 判斷). 各自獨立的源譜/改編譜 compact 不設 → 只自己面板顯示.
    setPlaybackSyncBoth(syncBoth);
    try {
      const res = side === "source"
        ? await window.scoreArranger.engine.toSourceMidi(
            sourcePath ?? undefined,
          )
        : await window.scoreArranger.engine.toMidi();
      if (!res.ok || !res.data) {
        setError(res.error ?? t("playback.error.getMidiFailed"));
        setState("idle");
        setActiveSide(null);
        setPlaybackSyncBoth(false);
        return;
      }
      const midiBytes = base64ToUint8Array(res.data.midi_base64);
      const midi = new Midi(midiBytes);

      await Tone.start();
      const router = await ensureInstruments();

      stopAllScheduled();
      Tone.Transport.position = 0;
      // 用 MIDI 首個 tempo 作為 Tone.Transport 的初始 BPM
      // (變速由各 note 的 absolute time 處理,不需要 Transport.bpm 動態追)
      const bpm = midi.header.tempos[0]?.bpm ?? 120;
      Tone.Transport.bpm.value = bpm;
      // 預算 measure 起始時間表,支援變速 / 變拍號 / 起拍 (不完全小節)
      // 起拍長度從 listNavigation 拿; 沒抓到時當 0 (與舊行為一致)。
      let pickupQuarters = 0;
      try {
        const nav = await window.scoreArranger.engine.listNavigation();
        if (nav.ok && nav.data) {
          pickupQuarters = nav.data.pickup_offset_quarters ?? 0;
        }
      } catch {
        /* listNavigation 失敗 → 假設無起拍 */
      }
      // 慢速練習 — 把所有時間軸 ×(1/rate). 注意要在 scheduling 跟 measure
      // starts 同時套用, 不然播放游標位置會跟聲音脫節。
      const stretch = 1 / playbackRate;

      // 0.1.63 F2: 逐拍時間表 (跟隨變速/變拍) — 給播放中節拍器 + count-in 用
      const beatGrid = computeBeatGrid(midi, pickupQuarters);
      // 0.1.65 C1: 播放中點擊音色取自共用 store (與獨立節拍器同一份)
      const metroSoundId = useSessionStore.getState().metronomeSoundId;
      const beatSec = beatGrid.length >= 2
        ? (beatGrid[1].time - beatGrid[0].time) * stretch
        : (60 / bpm) * stretch;

      // 0.1.63 D3: count-in 預備拍 — 音樂整體後移 countInOffset, 前面補空拍點擊
      const countInBars = useSessionStore.getState().countInBars;
      const firstNumer = midi.header.timeSignatures[0]?.timeSignature[0] ?? 4;
      const countInBeats = countInBars > 0 ? countInBars * firstNumer : 0;
      const countInOffset = countInBeats * beatSec;

      measureStartsRef.current = computeMeasureStarts(midi, pickupQuarters)
        .map((s) => s * stretch + countInOffset);

      // 把 track 列表更新到 state, 給 mute popover 顯示用. 用 idx 區分,
      // name 為空時 fallback 給 "Track N+1" — 避免 popover 顯示空白行.
      // engine 送過來的 partName 可能是 "Violin I  [violin]" 格式
      // (display + instrument_id, 同時給 routeTrack 跟使用者看), popover
      // 只給使用者看, 去掉 "[...]" 標籤. routeTrack 用 raw t.name, 不受影響.
      setKnownTracks(midi.tracks.map((t, i) => {
        const raw = t.name?.trim() || "";
        const display = raw.replace(/\s*\[[^\]]+\]\s*$/, "").trim();
        return { idx: i, name: display || raw || `Track ${i + 1}` };
      }));

      // 0.1.55 E: 鋼琴分手練習 — 跑前算「依名稱要 mute 的 track 集」.
      // upper/right_hand/RH/Piano(上) → RH 模式時要播放, LH 模式時 mute.
      // lower/left_hand/LH → 反之.
      const handMutedSet = new Set<number>();
      if (handFocus !== "all") {
        midi.tracks.forEach((track, i) => {
          const lower = (track.name || "").toLowerCase();
          const isLH = /(lower|left|\blh\b|l\.h\.|_lower|bass)/.test(lower);
          const isRH = /(upper|right|\brh\b|r\.h\.|_upper)/.test(lower);
          if (handFocus === "rh" && isLH) handMutedSet.add(i);
          if (handFocus === "lh" && isRH) handMutedSet.add(i);
        });
      }

      // 聲部音量重平衡 + solo (只影響播放). solo 非空 → 只放 solo 的 track。
      const soloActive = soloTracks.size > 0;
      const trackPlayable = (idx: number): boolean =>
        !mutedTracks.has(idx) && !handMutedSet.has(idx) &&
        (!soloActive || soloTracks.has(idx));
      // dB → 線性增益, velocity 上限 1 (Tone). 主要靠「壓低和聲」拉開層次。
      const velGain = (idx: number): number => {
        const db = trackGains[idx] ?? 0;
        return db === 0 ? 1 : 10 ** (db / 20);
      };

      // 0.1.64 F3: 選段漸進加速 — 取代正常排程, 每圈重排區段並提速。
      // 每一圈用 per-pass restart (Transport pause→cancel→position 0→重排→start),
      // 所以可逐圈換 rate; 走 measureNumberOffset 讓游標顯示真實小節號。
      if (
        loopEnabled && loopAccel
        && loopStart != null && loopEnd != null && loopEnd > loopStart
      ) {
        const unstretched = computeMeasureStarts(midi, pickupQuarters);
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
          const st = baseBpm / curBpm; // = 1 / rate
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
        startTracking();
        setState("playing");
        return;
      }

      let lastTime = 0;
      // 調音基準 A4 → 全局微調 cents (440 = 0)。例: 415Hz ≈ -101 cents (巴洛克),
      // 442Hz ≈ +8 cents。疊加進每音的 detune, 對所有樂器一致生效。
      const tuningCents =
        tuningHzRef.current === TUNING_DEFAULT
          ? 0
          : 1200 * Math.log2(tuningHzRef.current / TUNING_DEFAULT);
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
          humanizeRef.current && isBowedString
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
          if (humanizeRef.current && isBowedString) {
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
      totalDurationRef.current = lastTime;

      // VIZ-1 VU: 烤 per-track velocity envelope (每 step 秒一格的 peak velocity)。
      // rAF 只查表, 不重算。時間用「排程後的真實秒」= note.time*stretch+offset。
      {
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
        voiceEnvRef.current = { step, env };
      }

      Tone.Transport.scheduleOnce(() => {
        cancelRaf();
        setState("idle");
        setPlaybackMeasure(null);
        setPlaybackProgress(1);
        setActiveSide(null);
        setPlaybackSyncBoth(false);
        stopAllScheduled();
      }, lastTime + 0.3);

      // 0.1.63: 節拍器點擊 — count-in 預備拍 (D3) + 播放中逐拍 (F2)。
      // 都用同一 woodblock synth 並走 Transport.schedule (絕對時間), 所以
      // loop 回跳時自動重新觸發; Transport.cancel(0) 一起清掉。
      const needClicks = countInOffset > 0 || metronomeEnabledRef.current;
      if (needClicks) {
        if (!metronomeVoiceRef.current) {
          metronomeVoiceRef.current = new MetronomeVoice(-10);
        }
        const voice = metronomeVoiceRef.current;
        // D3 count-in: 音樂前的空拍 (k*beatSec), 每小節第 1 拍重音
        for (let k = 0; k < countInBeats; k++) {
          const accent = k % firstNumer === 0;
          const id = Tone.Transport.schedule((time) => {
            voice.fire(metroSoundId, accent ? "accent" : "normal", time);
          }, k * beatSec);
          scheduledIdsRef.current.push(id);
        }
        // F2: 播放中逐拍 — beatGrid 跟隨曲中變速/變拍, 強拍重音
        if (metronomeEnabledRef.current) {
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

      Tone.Transport.start("+0.1");
      startTracking();
      setState("playing");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("idle");
    } finally {
      playStartingRef.current = false;
    }
  };

  const handlePause = () => {
    if (state !== "playing") return;
    Tone.Transport.pause();
    cancelRaf();
    setState("paused");
  };

  /** 回到開頭 (不停止 — 若正在播放就跳到 0 繼續, 暫停就指針回 0) */
  const handleRewind = () => {
    Tone.Transport.seconds = 0;
    setPlaybackProgress(0);
    setPlaybackMeasure(1);
  };

  const handleStop = () => {
    stopAllScheduled();
    cancelRaf();
    setPlaybackSyncBoth(false);
    setPlaybackMeasure(null);
    setPlaybackProgress(0);
    setState("idle");
    setActiveSide(null);
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (state === "idle" || state === "loading") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = ratio * totalDurationRef.current;
    Tone.Transport.seconds = target;
    setPlaybackProgress(ratio);
    // seek 後立即同步 measure (即使在 paused 狀態, 游標也跟著拖曳走)
    const newMeasure = findMeasureAt(target);
    if (Number.isFinite(newMeasure)) setPlaybackMeasure(newMeasure);
  };

  const btn: React.CSSProperties = {
    padding: compact ? "4px 6px" : "6px 10px",
    border: "1px solid var(--button-border)",
    borderRadius: 4,
    background: "var(--button-bg)",
    color: "var(--button-fg)",
    cursor: "pointer",
    fontSize: compact ? 12 : 13,
    minWidth: compact ? 32 : 40,
  };

  // 互斥邏輯: 若 active side 不是本實例, 本實例的播放鈕應強制停掉舊播放, 再啟新
  const isThisSidePlaying = activeSide === side && state === "playing";
  const isThisSidePaused = activeSide === side && state === "paused";
  // 本實例的 disabled 條件: 對應素材沒有, 或別人在 loading
  const haveMaterial = side === "source"
    ? !!(sourcePath || sourceMusicXML)
    : !!arrangement;
  const disabled = !haveMaterial || state === "loading";
  const progressPercent = Math.round(playbackProgress * 100);
  const sideLabel = side === "source"
    ? t("playback.side.source")
    : t("playback.side.target");

  return (
    <div
      className="playback-controls"
      style={{
        display: "flex",
        flexWrap: "wrap",
        minWidth: 0,
        width: "max-content",
        maxWidth: "100%",
        boxSizing: "border-box",
        gap: 4,
        alignItems: "center",
        // active 那邊用 accent 邊框, 讓使用者一眼看到誰在播
        padding: compact ? "2px 6px" : 0,
        border: compact
          ? `1px solid ${
              isThisSidePlaying || isThisSidePaused
                ? "var(--accent)"
                : "var(--border)"
            }`
          : "none",
        borderRadius: 4,
      }}
    >
      <button
        onClick={handleRewind}
        disabled={disabled || (activeSide != null && activeSide !== side)}
        style={{
          ...btn,
          opacity: (disabled || (activeSide != null && activeSide !== side))
            ? 0.4 : 1,
        }}
        title={t("playback.rewind.title", { side: sideLabel })}
      >
        ⏮
      </button>
      {isThisSidePlaying ? (
        <button
          onClick={handlePause}
          style={btn}
          title={t("playback.pause.title")}
        >
          ⏸
        </button>
      ) : (
        <button
          onClick={handlePlay}
          disabled={disabled || (activeSide != null && activeSide !== side
            && state === "playing")}
          style={{
            ...btn,
            opacity: (
              disabled || (activeSide != null && activeSide !== side
                && state === "playing")
            ) ? 0.4 : 1,
            background: isThisSidePaused ? "var(--accent)" : btn.background,
            color: isThisSidePaused ? "var(--accent-fg)" : btn.color,
          }}
          title={isThisSidePaused
            ? t("playback.resume.title", { side: sideLabel })
            : t("playback.play.title", { side: sideLabel })}
        >
          {state === "loading" && activeSide === side
            ? "⌛"
            : "▶"}
        </button>
      )}
      <button
        onClick={handleStop}
        disabled={state === "idle"}
        style={{ ...btn, opacity: state === "idle" ? 0.5 : 1 }}
        title={t("playback.stop.title")}
      >
        ⏹
      </button>
      <div
        onClick={handleSeek}
        style={{
          // 0.1.37: 改成 flex 伸縮 — en/ja 工具列文字較寬時, progress bar
          // 自動吃掉空間, 不讓 ... / gear 按鈕被擠出視窗.
          // min/max 範圍 60-160px, 視窗夠寬時不會誇張變長.
          flex: compact ? "1 1 60px" : "1 1 140px",
          minWidth: 60,
          maxWidth: compact ? 80 : 160,
          height: 6,
          background: "var(--bg-tertiary)",
          borderRadius: 3,
          marginLeft: 6,
          cursor: state === "idle" ? "default" : "pointer",
          position: "relative",
          border: "1px solid var(--border-light)",
        }}
        title={state === "idle"
          ? t("playback.progress.idle")
          : t("playback.progress.seek", { percent: progressPercent })}
      >
        <div
          style={{
            width: `${progressPercent}%`,
            height: "100%",
            background: "var(--accent)",
            borderRadius: 3,
            transition: "width 80ms linear",
          }}
        />
      </div>
      {/* 0.1.61: 速度改用 BPM (取代 1.5x/0.75x 倍率) — 顯示實際 ♩=BPM + 義式術語.
          base 取自樂譜 tempo; 沒有時退回百分比。練習用很常切, compact 也顯示。 */}
      {(() => {
        // 根本修: 原譜播放器讀「原譜自己」的 BPM; 改編譜/工具列讀改編譜 tempo,
        // 沒改編時退回原譜 BPM。一律有值 (預設 120) → 永遠顯示 ♩=BPM 而非 %。
        const baseBpm = side === "source"
          ? (sourceBpm ?? 120)
          : (arrangement?.tempo?.base_bpm ?? sourceBpm ?? 120);
        const RATE_OPTS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
        const effBpm = baseBpm != null
          ? Math.round(baseBpm * playbackRate)
          : null;
        return (
          <label
            title={t("playback.rate.title")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              fontSize: 11,
              color: "var(--fg-muted)",
              marginLeft: 8,
            }}
          >
            <span aria-hidden>♩</span>
            <select
              value={playbackRate}
              onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
              disabled={state !== "idle"}
              style={{
                fontSize: 11,
                padding: "1px 3px",
                border: "1px solid var(--border)",
                borderRadius: 3,
                background: "var(--bg-panel)",
                color: "var(--fg-primary)",
              }}
            >
              {RATE_OPTS.map((r) => {
                const label = baseBpm != null
                  ? `=${Math.round(baseBpm * r)}${
                    r === 1 ? ` ${t("playback.rate.original")}` : ""
                  }`
                  : `${Math.round(r * 100)}%`;
                return (
                  <option key={r} value={r}>{label}</option>
                );
              })}
            </select>
            {effBpm != null && (
              <span style={{ opacity: 0.85, whiteSpace: "nowrap" }}>
                {bpmToTempoTerm(effBpm)}
              </span>
            )}
          </label>
        );
      })()}
      {/* 調音基準 A4 — 415 巴洛克 / 442 樂團獨奏 等。非 440 時高亮提示 (避免
          「為什麼聽起來偏低」的困惑)。idle 才能改 (跟速度一致)。 */}
      {(() => {
        const TUNINGS: Array<[number, string]> = [
          [415, t("playback.tuning.baroque")],
          [430, t("playback.tuning.classical")],
          [440, t("playback.tuning.standard")],
          [442, t("playback.tuning.orchestra")],
          [443, ""],
          [444, ""],
        ];
        // 若 store 值不在預設清單 (理論上不會), 補進去免 select 空白
        if (!TUNINGS.some(([hz]) => hz === tuningHz)) {
          TUNINGS.push([tuningHz, ""]);
          TUNINGS.sort((a, b) => a[0] - b[0]);
        }
        const nonStd = tuningHz !== TUNING_DEFAULT;
        return (
          <label
            title={t("playback.tuning.title")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 3,
              fontSize: 11,
              color: nonStd ? "var(--accent)" : "var(--fg-muted)",
              marginLeft: 6,
            }}
          >
            <span aria-hidden style={{ fontWeight: 600 }}>A=</span>
            <select
              value={tuningHz}
              onChange={(e) => setTuningHz(parseFloat(e.target.value))}
              disabled={state !== "idle"}
              style={{
                fontSize: 11,
                padding: "1px 3px",
                border: `1px solid ${nonStd ? "var(--accent)" : "var(--border)"}`,
                borderRadius: 3,
                background: "var(--bg-panel)",
                color: nonStd ? "var(--accent)" : "var(--fg-primary)",
                fontWeight: nonStd ? 600 : 400,
              }}
            >
              {TUNINGS.map(([hz, tag]) => (
                <option key={hz} value={hz}>
                  {hz}{tag ? ` ${tag}` : ""}
                </option>
              ))}
            </select>
          </label>
        );
      })()}
      {/* 取樣關閉警示 badge — 不分 compact 模式一律顯示。0.1.117 教訓:
          取樣 checkbox 只在非 compact 渲染, 開關被關掉後沒有任何視覺提示,
          使用者只聽到「鋼琴變正弦波」卻找不到原因。點擊直接開回取樣。 */}
      {!useSamples && (
        <button
          type="button"
          onClick={() => state === "idle" && setUseSamples(true)}
          disabled={state !== "idle"}
          title={t("playback.synthBadge.hint")}
          style={{
            fontSize: 10,
            padding: "2px 8px",
            marginLeft: 6,
            border: "1px solid var(--accent)",
            borderRadius: 999,
            background: "transparent",
            color: "var(--accent)",
            fontWeight: 600,
            cursor: state === "idle" ? "pointer" : "default",
            whiteSpace: "nowrap",
          }}
        >
          ⚠ {t("playback.synthBadge.label")}
        </button>
      )}
      {/* VIZ-1: 聲部即時音量表 — 首次播放後才有 track 列表 */}
      {knownTracks.length > 0 && (
        <VuMeters
          tracks={knownTracks}
          envRef={voiceEnvRef}
          playing={state === "playing"}
          levelFor={vuLevelFor}
        />
      )}
      {/* 0.1.54 D: 節拍器 toggle — 開啟時播放每拍打點 */}
      <button
        type="button"
        onClick={() => setMetronomeEnabled((x) => !x)}
        title={t("playback.metronome.title")}
        style={{
          ...btn,
          fontSize: 11,
          padding: "4px 8px",
          minWidth: 0,
          marginLeft: 4,
          background: metronomeEnabled
            ? "var(--accent)" : btn.background,
          color: metronomeEnabled
            ? "#fff" : (btn.color as string),
        }}
      >
        🥁
      </button>
      {/* 聲部 mute — compact / non-compact 都顯示. 內容 popover, 點外部關閉 */}
      <div
        ref={muteRef}
        style={{ position: "relative", marginLeft: 4 }}
      >
        <button
          type="button"
          onClick={() => setMuteOpen((x) => !x)}
          title={t("playback.mute.title")}
          style={{
            ...btn,
            fontSize: 11,
            padding: "4px 8px",
            minWidth: 0,
            background: mutedTracks.size > 0
              ? "var(--accent)" : btn.background,
            color: mutedTracks.size > 0
              ? "var(--accent-fg)" : btn.color,
          }}
        >
          {mutedTracks.size > 0 ? `🔇 ${mutedTracks.size}` : "🎚"}
        </button>
        {muteOpen && (
          <div
            className="sa-glass"
            style={{
              position: "absolute",
              top: "calc(100% + 6px)",
              right: 0,
              minWidth: 300,
              maxHeight: 320,
              overflowY: "auto",
              // 0.1.90: 玻璃質感由 .sa-glass 提供 (背景/邊框/陰影/blur);
              // 此處不再 inline 設 background/border/boxShadow 以免蓋掉。
              borderRadius: "var(--r-m)",
              padding: 10,
              zIndex: 100,
              fontSize: 12,
              animation: "popin .22s var(--ease-spring)",
            }}
          >
            <div style={{
              fontSize: 11,
              color: "var(--fg-muted)",
              marginBottom: 6,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}>
              <span>{t("playback.balance.heading")}</span>
              {(mutedTracks.size > 0 || soloTracks.size > 0
                || Object.keys(trackGains).length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setMutedTracks(new Set());
                    setSoloTracks(new Set());
                    setTrackGains({});
                  }}
                  style={{
                    fontSize: 10,
                    padding: "1px 6px",
                    border: "1px solid var(--border)",
                    borderRadius: 3,
                    background: "transparent",
                    color: "var(--fg-muted)",
                    cursor: "pointer",
                  }}
                >
                  {t("playback.mute.clear")}
                </button>
              )}
            </div>
            {/* 自動平衡: 依聲部功能算預設音量 (旋律浮出 / 和聲退後) */}
            <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
              {([
                ["melodyFirst", t("playback.balance.melodyFirst")],
                ["chamber", t("playback.balance.chamber")],
                ["flat", t("playback.balance.flat")],
              ] as const).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyAutoBalance(preset)}
                  title={t("playback.balance.autoHint")}
                  style={{
                    flex: 1,
                    fontSize: 10,
                    padding: "3px 4px",
                    border: "1px solid var(--border)",
                    borderRadius: 4,
                    background: "var(--bg-tertiary)",
                    color: "var(--fg-secondary)",
                    cursor: "pointer",
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            {knownTracks.length === 0 ? (
              <div style={{ color: "var(--fg-tertiary)", fontSize: 11 }}>
                {t("playback.mute.empty")}
              </div>
            ) : (
              knownTracks.map((tr) => {
                const muted = mutedTracks.has(tr.idx);
                const solo = soloTracks.has(tr.idx);
                const gain = trackGains[tr.idx] ?? 0;
                return (
                  <div
                    key={tr.idx}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "3px 0",
                      color: muted
                        ? "var(--fg-tertiary)"
                        : "var(--fg-primary)",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={!muted}
                      title={t("playback.mute.title")}
                      onChange={(e) => {
                        setMutedTracks((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.delete(tr.idx);
                          else next.add(tr.idx);
                          return next;
                        });
                      }}
                    />
                    <span
                      title={tr.name}
                      style={{
                        flex: 1,
                        minWidth: 56,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        textDecoration: muted ? "line-through" : "none",
                      }}
                    >
                      {tr.name}
                    </span>
                    <input
                      type="range"
                      min={-24}
                      max={6}
                      step={1}
                      value={gain}
                      disabled={muted}
                      title={t("playback.balance.volume")}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setTrackGains((prev) => {
                          const next = { ...prev };
                          if (v === 0) delete next[tr.idx];
                          else next[tr.idx] = v;
                          return next;
                        });
                      }}
                      style={{ width: 78 }}
                    />
                    <span
                      style={{
                        width: 40,
                        textAlign: "right",
                        fontSize: 10,
                        fontVariantNumeric: "tabular-nums",
                        color: gain !== 0
                          ? "var(--accent)"
                          : "var(--fg-tertiary)",
                      }}
                    >
                      {gain > 0 ? `+${gain}` : gain} dB
                    </span>
                    <button
                      type="button"
                      title={t("playback.balance.solo")}
                      onClick={() => {
                        setSoloTracks((prev) => {
                          const next = new Set(prev);
                          if (next.has(tr.idx)) next.delete(tr.idx);
                          else next.add(tr.idx);
                          return next;
                        });
                      }}
                      style={{
                        width: 20,
                        height: 18,
                        fontSize: 9,
                        fontWeight: 700,
                        border: "1px solid var(--border)",
                        borderRadius: 3,
                        cursor: "pointer",
                        background: solo ? "var(--accent)" : "transparent",
                        color: solo
                          ? "var(--accent-fg)"
                          : "var(--fg-tertiary)",
                      }}
                    >
                      S
                    </button>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
      {!compact && (
        <label
          title={
            sampleLoadFailedRef.current
              ? t("playback.samples.failed")
              : t("playback.samples.hint")
          }
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            fontSize: 11,
            color: "var(--fg-muted)",
            marginLeft: 4,
          }}
        >
          <input
            type="checkbox"
            checked={useSamples}
            onChange={(e) => setUseSamples(e.target.checked)}
            disabled={state !== "idle"}
          />
          {t("playback.samples.label")}
        </label>
      )}

      {!compact && (
        <label
          title={t("playback.humanize.hint")}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            fontSize: 11,
            color: "var(--fg-muted)",
            marginLeft: 4,
          }}
        >
          <input
            type="checkbox"
            checked={humanizeStrings}
            onChange={(e) => setHumanizeStrings(e.target.checked)}
            disabled={state !== "idle"}
          />
          {t("playback.humanize.label")}
        </label>
      )}

      {!compact && (
        <>
          <label
            title={t("playback.loop.hint")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              fontSize: 11,
              color: "var(--fg-muted)",
              marginLeft: 8,
            }}
          >
            <input
              type="checkbox"
              checked={loopEnabled}
              onChange={(e) => setLoopEnabled(e.target.checked)}
            />
            🔁
          </label>
          <input
            type="number"
            min={1}
            placeholder={t("playback.loop.from.placeholder")}
            value={loopStart ?? ""}
            onChange={(e) => setLoopStart(
              e.target.value ? parseInt(e.target.value, 10) : null,
            )}
            style={{
              width: 50,
              padding: "2px 4px",
              fontSize: 11,
              border: "1px solid var(--border)",
              borderRadius: 3,
              background: "var(--bg-panel)",
              color: "var(--fg-primary)",
            }}
            title={t("playback.loop.from.title")}
          />
          <span style={{ color: "var(--fg-tertiary)", fontSize: 11 }}>–</span>
          <input
            type="number"
            min={1}
            placeholder={t("playback.loop.to.placeholder")}
            value={loopEnd ?? ""}
            onChange={(e) => setLoopEnd(
              e.target.value ? parseInt(e.target.value, 10) : null,
            )}
            style={{
              width: 50,
              padding: "2px 4px",
              fontSize: 11,
              border: "1px solid var(--border)",
              borderRadius: 3,
              background: "var(--bg-panel)",
              color: "var(--fg-primary)",
            }}
            title={t("playback.loop.to.title")}
          />
          {/* 0.1.64 F3: 選段漸進加速 */}
          {loopEnabled && (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 3,
                fontSize: 11,
                color: "var(--fg-muted)",
              }}
              title={t("playback.loopAccel.title")}
            >
              <input
                type="checkbox"
                checked={loopAccel}
                onChange={(e) => setLoopAccel(e.target.checked)}
              />
              ⏩
            </label>
          )}
          {loopEnabled && loopAccel && (
            <>
              <input
                type="number"
                min={1}
                max={30}
                value={loopAccelStep}
                onChange={(e) =>
                  setLoopAccelStep(parseInt(e.target.value, 10) || 5)}
                title={t("playback.loopAccel.step.title")}
                style={{
                  width: 42,
                  padding: "2px 4px",
                  fontSize: 11,
                  border: "1px solid var(--border)",
                  borderRadius: 3,
                  background: "var(--bg-panel)",
                  color: "var(--fg-primary)",
                }}
              />
              <span style={{ color: "var(--fg-tertiary)", fontSize: 11 }}>
                →♩
              </span>
              <input
                type="number"
                min={40}
                max={300}
                value={loopAccelMax}
                onChange={(e) =>
                  setLoopAccelMax(parseInt(e.target.value, 10) || 160)}
                title={t("playback.loopAccel.max.title")}
                style={{
                  width: 48,
                  padding: "2px 4px",
                  fontSize: 11,
                  border: "1px solid var(--border)",
                  borderRadius: 3,
                  background: "var(--bg-panel)",
                  color: "var(--fg-primary)",
                }}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
