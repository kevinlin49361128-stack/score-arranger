import { useRef } from "react";
import * as Tone from "tone";
import { PolyBowedString } from "./bowedStringSynth";
import { VSCO2_MANIFEST } from "../data/vsco2Manifest";
import {
  SAMPLER_CONFIGS,
  VSCO_TRIM,
  resolveSamplerBase,
  type SamplerKey as SamplerCfgKey,
} from "./instrumentConfig";
import {
  type InstrumentRouter,
  PolyPluckSynth,
  setVibratoHumanize,
} from "./playbackSupport";

interface InstrumentEngineOptions {
  useSamples: boolean;
  physicalStrings: boolean;
  humanizeRef: { current: boolean };
}

/**
 * 播放樂器組 (取樣 / 合成 / 物理建模) 與 reverb→limiter 主匯流排的生命週期。
 * ensureInstruments 首次呼叫才建立節點; disposeInstruments 於卸載時釋放。
 */
export function useInstrumentEngine({
  useSamples, physicalStrings, humanizeRef,
}: InstrumentEngineOptions) {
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
  // Each hook owns an output fence. Retiring this graph cannot silence another
  // player's Tone context or the independent accompaniment AudioContext.
  const outputRef = useRef<Tone.Gain | null>(null);
  const graphGenerationRef = useRef(0);
  const pendingEnsureRef = useRef<Promise<InstrumentRouter> | null>(null);
  const pendingWaitsRef = useRef(new Set<() => void>());
  const corePendingRef = useRef<Tone.Sampler[]>([]);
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

  // 載入樂器
  const initializeInstruments = async (generation: number): Promise<InstrumentRouter> => {
    const current = () => generation === graphGenerationRef.current;
    const assertCurrent = () => {
      if (!current()) throw Error("已取消樂器準備");
    };
    const awaitCurrent = <T,>(promise: PromiseLike<T>): Promise<T> => new Promise((resolve, reject) => {
      const waiters = pendingWaitsRef.current;
      const cancelled = () => { waiters.delete(cancelled); reject(Error("已取消樂器準備")); };
      if (!current()) { cancelled(); return; }
      waiters.add(cancelled);
      void Promise.resolve(promise).then((value) => {
        waiters.delete(cancelled);
        if (current()) resolve(value); else cancelled();
      }, (error) => { waiters.delete(cancelled); reject(error); });
    });
    // === 全局 reverb master bus ===
    // 所有樂器都先 connect 進 reverb, reverb → limiter → destination.
    // wet=0.12 讓房間感不會蓋掉旋律. decay=1.4 對應小室內樂的空間.
    if (!outputRef.current) outputRef.current = new Tone.Gain(1).toDestination();
    if (!limiterRef.current) limiterRef.current = new Tone.Limiter(-1).connect(outputRef.current);
    if (!reverbRef.current) {
      // 0.1.96 A2: 略放大房間 (decay 1.4→1.9) + preDelay 22ms 讓直達音與殘響分離,
      //   更接近小型音樂廳而非乾錄音室; wet 仍保守 (0.13) 避免蓋掉旋律清晰度.
      //   (真正的錄製廳堂 IR convolution 需外掛 IR 音檔, 列為 A2 後續資產升級.)
      const rv = new Tone.Reverb({ decay: 1.9, preDelay: 0.022, wet: 0.13 });
      // Publish ownership before awaiting: stop/unmount must dispose pending IRs.
      reverbRef.current = rv;
      rv.connect(limiterRef.current);
      // Tone.Reverb 用 async generate impulse response; 等它 ready 再返回
      try {
        await awaitCurrent(rv.ready);
      } catch {
        /* ignore */
      }
      assertCurrent();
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
        await awaitCurrent(Promise.resolve(ctx.workletsAreReady?.()));
      } catch {
        /* 理論上 CSP 修好後不會走到; 失敗也不擋其餘樂器播放 */
      }
      assertCurrent();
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
        // Includes both core and background VSCO samplers. A cancellation can
        // happen before they are selected into an instrument ref or bank.
        corePendingRef.current.push(sampler);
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
      const localRoot = await awaitCurrent(window.scoreArranger.engine
        .samplesLocalRoot()
        .catch(() => null));
      assertCurrent();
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
      await awaitCurrent(Promise.all(all.map((x) => x.ready)));
      assertCurrent();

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
      void awaitCurrent(Promise.all(vscoAll.map((x) => x.ready))).then(() => {
        if (!current()) return; // Disposed samplers must never re-enter a new bank.
        settleVsco("violin", vscoBuilds.violin, violinChainIn);
        // viola 共用 violin 的亮度/定位鏈 (v1 — 專屬鏈列為後續)
        settleVsco("viola", vscoBuilds.viola, violinChainIn);
        settleVsco("cello", vscoBuilds.cello, celloChainIn);
      }).catch(() => {
        // Background articulation is optional. If its graph was retired its
        // nodes are already disposed; otherwise retain the core fallback.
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
        assertCurrent();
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

  const ensureInstruments = (): Promise<InstrumentRouter> => {
    if (pendingEnsureRef.current) return pendingEnsureRef.current;
    const generation = graphGenerationRef.current;
    const pending = initializeInstruments(generation).catch((error) => {
      if (generation === graphGenerationRef.current) disposeInstruments();
      throw error;
    });
    pendingEnsureRef.current = pending;
    const settled = () => {
      // An old completion must not clear a newer generation's in-flight work.
      if (pendingEnsureRef.current === pending) pendingEnsureRef.current = null;
    };
    void pending.then(settled, settled);
    return pending;
  };

  const disposeInstruments = () => {
      graphGenerationRef.current++;
      pendingEnsureRef.current = null;
      const pendingWaits = pendingWaitsRef.current;
      pendingWaitsRef.current = new Set();
      for (const cancel of [...pendingWaits]) cancel();
      // Silence already-triggered envelopes/reverb BEFORE clearing references.
      // Never reconnect this retired bus: a later ensure creates a fresh graph.
      if (outputRef.current) {
        outputRef.current.gain.value = 0;
        outputRef.current.disconnect();
      }
      // Aliased fallback refs and already-published samplers refer to the same
      // nodes. Dispose each once; one faulty node must not abort remaining cleanup.
      const owned = new Set([
        pianoRef.current, violinRef.current, celloRef.current, fluteRef.current,
        clarinetRef.current, guitarRef.current, harpRef.current, harpsichordRef.current,
        harpsichordFallbackRef.current, fallbackRef.current, violinFallbackRef.current,
        violinPhysicalRef.current, celloPhysicalRef.current, reverbRef.current,
        limiterRef.current, outputRef.current, stringVibratoRef.current,
        violinFilterRef.current, celloFilterRef.current, violinPannerRef.current,
        celloPannerRef.current, vibDepthLfoRef.current, vibRateLfoRef.current,
        ...corePendingRef.current, ...vscoPendingRef.current,
        ...Object.values(vscoBankRef.current).flatMap((bank) =>
          [bank.sustain.soft, bank.sustain.loud, bank.staccato?.soft, bank.staccato?.loud]),
      ]);
      for (const node of owned) {
        try { node?.dispose(); } catch { /* The disconnected output is already silent. */ }
      }
      corePendingRef.current = [];
      vscoPendingRef.current = [];
      vscoBankRef.current = {};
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
      outputRef.current = null;
      violinFilterRef.current = null;
      celloFilterRef.current = null;
      violinPannerRef.current = null;
      celloPannerRef.current = null;
      vibDepthLfoRef.current = null;
      vibRateLfoRef.current = null;
      stringVibratoRef.current = null;
      samplesLoadedRef.current = false;
      sampleLoadFailedRef.current = false;
  };

  return {
    ensureInstruments,
    disposeInstruments,
    // Workspace handoff retires its audio graph, including pending initialization.
    silenceInstruments: disposeInstruments,
    violinFilterRef,
    celloFilterRef,
    vscoBankRef,
    sampleLoadFailedRef,
    stringVibratoRef,
    vibDepthLfoRef,
    vibRateLfoRef,
  };
}
